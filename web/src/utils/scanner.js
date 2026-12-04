// 條碼槍：條碼槍就像鍵盤，會在極短時間內「打」出一串字再按 Enter。
// 這裡偵測這種快速輸入，當成一次掃碼，交給目前畫面處理：
//   - 單據頁（進貨、銷貨、報價、訂單、採購、調撥）：直接加入明細，同商品數量 +1
//   - 其他頁：跳到該商品的詳細資料
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';

const MAX_GAP = 50;   // 兩個字之間超過這麼久（毫秒）就視為人手打字
const MIN_LEN = 4;    // 至少幾個字才算條碼

/* ---------- 各畫面登記自己的處理方式（後登記、正在顯示的優先） ---------- */
const handlers = [];

// 在頁面元件裡呼叫：useScan((product, code) => { ...; return true })
// 回傳 false 表示這次不處理，改用預設動作（跳到商品頁）
export function useScan(fn) {
  const on = () => { if (!handlers.includes(fn)) handlers.push(fn); };
  const off = () => { const i = handlers.indexOf(fn); if (i >= 0) handlers.splice(i, 1); };
  onMounted(on);
  onActivated(on);
  onDeactivated(off);
  onBeforeUnmount(off);
}

/* ---------- 單據頁共用：把掃到的商品加進明細 ---------- */
// items：明細陣列 ref；newRow：建立空白列；fill(row, p)：選了商品後要做的事（帶入單價等）
// track：要記錄編號時傳 { warehouseId, whName }（銷貨、調撥）；不傳就只加數量（報價、訂單、採購、進貨）
export function addScannedItem(items, p, newRow, fill, track = null) {
  const list = items.value;
  let row = list.find((r) => r.product_id === p.id && !r.src_item_id);
  const serial = track && p.serial > 0 && (!row || (Number(row.qty) || 0) >= 0) ? p.serial : 0;

  if (serial) {
    const used = list.flatMap((r) => (r.product_id === p.id ? r.serials || [] : []));
    if (used.includes(serial)) {
      ElMessage.warning({ message: `編號 ${fmtSerial(serial)} 已經掃過了`, duration: 2500 });
      return row;
    }
    const here = p.units?.[track.warehouseId];
    if (!here?.units.some((u) => u.serial === serial)) {
      ElMessage.error({ message: `${p.internal_sku} 編號 ${fmtSerial(serial)} 不在${track.whName}倉（可能已賣出或在其他倉）`, duration: 4000 });
      return row;
    }
    // 還有更舊的沒拿：提醒先賣舊的（不擋）
    const older = [];
    if (here.old > 0) older.push(`00000×${here.old}`);
    older.push(...here.units.filter((u) => u.serial < serial && !used.includes(u.serial)).map((u) => fmtSerial(u.serial)));
    if (older.length) {
      const list2 = older.length > 4 ? [...older.slice(0, 4), `…共 ${older.length} 項`] : older;
      ElMessage.warning({ message: `${track.whName}還有更舊的：${list2.join('、')}，建議先賣舊的`, duration: 5000, showClose: true });
    }
  }

  if (row) {
    row.qty = (Number(row.qty) || 0) + 1;
  } else {
    row = list.find((r) => !r.product_id);
    if (!row) { list.push(newRow()); row = list[list.length - 1]; }
    row.product_id = p.id;
    row.qty = 1;
    fill(row, p);
  }
  if (serial) row.serials = [...(row.serials || []), serial].sort((a, b) => a - b);
  flash(row);
  ElMessage.success({ message: `已加入：${p.internal_sku} ${p.name}${serial ? ` 編號 ${fmtSerial(serial)}` : ''}（數量 ${row.qty}）`, duration: 1500 });
  return row;
}

export const fmtSerial = (n) => String(n).padStart(5, '0');

// 移除明細上某個已掃的編號（數量一起減 1）
export function removeSerial(row, n) {
  row.serials = (row.serials || []).filter((x) => x !== n);
  if ((Number(row.qty) || 0) > 1) row.qty -= 1;
}

// 剛加入 / 數量變動的那一列閃一下
function flash(row) {
  row._flash = Date.now();
  const t = row._flash;
  setTimeout(() => { if (row._flash === t) row._flash = 0; }, 1200);
}
export const scanRowClass = ({ row }) => (row._flash ? 'scan-flash' : '');

/* ---------- 鍵盤偵測 ---------- */
// 中文輸入法開著時 e.key 會是 'Process'，改用實體按鍵位置換算
const CODE_CHAR = { Minus: '-', Period: '.', Slash: '/', Space: ' ', Equal: '=' };
function charOf(e) {
  if (e.key && e.key.length === 1) return e.key;
  if (e.key === 'Process' || e.key === 'Unidentified') {
    if (/^Key[A-Z]$/.test(e.code)) return e.shiftKey ? e.code[3] : e.code[3].toLowerCase();
    if (/^(Digit|Numpad)\d$/.test(e.code)) return e.code.slice(-1);
    return CODE_CHAR[e.code] || '';
  }
  return '';
}

let buf = '';
let last = 0;
let busy = false;

function onKeydown(e) {
  if (e.ctrlKey || e.altKey || e.metaKey) { buf = ''; return; }
  const now = performance.now();
  const gap = now - last;
  last = now;

  if (e.key === 'Enter') {
    const code = buf;
    buf = '';
    if (code.length >= MIN_LEN && gap < MAX_GAP * 2) {
      // 是條碼：不要讓 Enter 送出表單，並把剛剛打進輸入框的字收回
      e.preventDefault();
      e.stopPropagation();
      undoTyped(code);
      handle(code.trim());
    }
    return;
  }
  const ch = charOf(e);
  if (!ch) { if (e.key !== 'Shift') buf = ''; return; }
  buf = gap < MAX_GAP ? buf + ch : ch;
}

function undoTyped(code) {
  const el = document.activeElement;
  if (!el || !('value' in el) || typeof el.value !== 'string') return;
  if (el.value.toUpperCase().endsWith(code.toUpperCase())) {
    el.value = el.value.slice(0, -code.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // 掃的時候游標在商品搜尋框裡：收起下拉選單
  if (el.closest?.('.el-select')) el.blur();
}

let fallback = null;

// 多筆符合時的選擇視窗（畫面在 MainLayout）
export const scanChoice = reactive({ show: false, code: '', rows: [], resolve: null });
function choose(code, rows) {
  return new Promise((resolve) => Object.assign(scanChoice, { show: true, code, rows, resolve }));
}
export function pickChoice(p) {
  const r = scanChoice.resolve;
  Object.assign(scanChoice, { show: false, resolve: null });
  r?.(p || null);
}

async function handle(code) {
  if (busy) return;
  busy = true;
  try {
    const rows = await api.get('/products/lookup', { params: { code } });
    if (!rows.length) {
      ElMessage.error({ message: `找不到條碼「${code}」的商品`, duration: 3000 });
      return;
    }
    // 廠商料號重複（例如同款不同顏色）：跳出視窗讓使用者點選
    const p = rows.length > 1 ? await choose(code, rows) : rows[0];
    if (!p) return;
    for (let i = handlers.length - 1; i >= 0; i--) {
      if ((await handlers[i](p, code)) !== false) return;
    }
    fallback?.(p, code, rows);
  } finally {
    busy = false;
  }
}

// 主畫面啟動掃碼；fb(product, code, rows) 是沒有頁面處理時的預設動作
export function startScanner(fb) {
  fallback = fb;
  window.addEventListener('keydown', onKeydown, true);
  return () => window.removeEventListener('keydown', onKeydown, true);
}
