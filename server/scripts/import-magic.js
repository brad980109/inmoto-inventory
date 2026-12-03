/**
 * 從「神奇」進銷存的 PostgreSQL 備份（pg_dump custom 格式）匯入：
 *   商品（含四種成本、三種售價、品牌、分類、圖片）、各倉庫存、供應商、客戶
 *
 * 用法（請先停止系統）：
 *   npm run import:magic -- --dump <magicbaby_in.PostgreSQL9.2> --images <商品圖資料夾>
 *
 * 選項：--inactive-years <N>  零庫存且超過 N 年沒有進出貨的商品設為停用（預設 1，設 0 不停用）
 *
 * 只能匯入到「還沒有商品」的資料庫，避免重複。重新匯入前請先清空 data/ 與 uploads/。
 * 匯入完成會在 data/ 產生「匯入報告_*.xlsx」，列出負庫存、找不到的圖片等需要人工確認的項目。
 */
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { openDump, parseCopy } from './pgdump.js';
import { db, tx, DATA_DIR, UPLOAD_DIR } from '../src/db.js';
import { changeStock } from '../src/stock.js';

/* ---------- 設定：舊倉庫代號 → 新倉庫 ---------- */
const WAREHOUSE_MAP = {
  A: { name: '中和', alert: 1, sort: 1 },          // 舊：總倉
  B: { name: '安坑', alert: 1, sort: 2 },          // 舊：安坑倉
  N: { name: '寄倉貨-安東', alert: 0, sort: 3 },   // 舊：寄倉貨-安東
  F: { name: 'T4倉', alert: 0, sort: 4 },          // 舊：T4倉
};
const IMPORT_NOTE = '舊系統期初匯入';

/* ---------- 參數 ---------- */
const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const dumpFile = arg('dump');
let imageDir = arg('images');
const inactiveYears = arg('inactive-years') === null ? 1 : Number(arg('inactive-years'));
// 帳款：只保留最近 N 個月單據的未收 / 未付餘額，更早的視為已結清
const openMonths = arg('open-months') === null ? 12 : Number(arg('open-months'));
const openCutoff = (() => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - (openMonths - 1));
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}01`;
})();
if (!dumpFile || !fs.existsSync(dumpFile)) {
  console.error('請用 --dump 指定舊系統備份檔，例如 magicbaby_in.PostgreSQL9.2');
  process.exit(1);
}
if (imageDir && fs.existsSync(path.join(imageDir, 'Item'))) imageDir = path.join(imageDir, 'Item');
if (imageDir && !fs.existsSync(imageDir)) {
  console.error(`找不到圖片資料夾：${imageDir}`);
  process.exit(1);
}
if (db.prepare('SELECT COUNT(*) AS c FROM products').get().c > 0) {
  console.error('資料庫裡已經有商品，為避免重複匯入已停止。\n要重新匯入，請先停止系統並刪除 data/ 與 uploads/ 資料夾。');
  process.exit(1);
}

/* ---------- 讀取舊資料 ---------- */
console.log(`讀取 ${dumpFile} …`);
const dump = openDump(dumpFile);
/** 讀取資料表；cols 指定只取哪些欄位（大表省記憶體），filter 先過濾原始列 */
function table(name, cols = null, filter = null) {
  const td = dump.tableData(name);
  if (!td) throw new Error(`備份裡找不到資料表 ${name}`);
  const { columns, rows } = parseCopy(td);
  const pick = (cols || columns).map((c) => [c, columns.indexOf(c)]);
  const out = [];
  for (const r of rows) {
    const o = Object.fromEntries(pick.map(([c, i]) => [c, i >= 0 ? r[i] : null]));
    if (!filter || filter(o)) out.push(o);
  }
  return out;
}
const T = {
  item: table('i_item'),
  whs: table('i_whs'),
  wh: table('i_wh'),
  vend: table('p_vend'),
  cust: table('g_cust'),
  gp1: table('i_itemgp1'),
  gp2: table('i_itemgp2'),
};
console.log(`商品 ${T.item.length}、庫存列 ${T.whs.length}、供應商 ${T.vend.length}、客戶 ${T.cust.length}`);

const HEAD_COLS = ['dt_apply', 'id_wh', 'id_crncy', 'ri_exchg', 'am_tot', 'am_tax', 'am_sum', 'am_b', 'rm', 'ar_dlv', 'nm_invo', 'nn_cell', 'nn_tel', 'update_user', 'id_emp', 'fg_closs'];
const LINE_COLS = ['no_seq', 'id_item', 'nm_item', 'um', 'qt_apply', 'qt_tran', 'qt_dlv', 'pr_g', 'pr_p', 'am_sum', 'am_local', 'id_wh', 'rm', 'fg_free', 'no_org', 'no_org_seq'];
const H = {
  sm: table('g_sm', ['no_sm', 'id_cust', 'fg_rcv', 'am_ar', ...HEAD_COLS]),
  sms: table('g_sms', ['no_sm', ...LINE_COLS]),
  piq: table('p_piq', ['no_piq', 'fg_piq', 'id_vend', 'fg_pay', 'am_ap', 'am_local', ...HEAD_COLS]),
  piqs: table('p_piqs', ['no_piq', ...LINE_COLS]),
  tran: table('i_tran', ['no_tran', 'fg_tran', 'dt_tran', 'id_wh', 'id_whi', 'rm', 'update_user'], (o) => o.fg_tran === 'IM'),
  trans: table('i_trans', ['no_tran', 'fg_tran', 'no_seq', 'id_item', 'nm_item', 'qt_tran', 'qt_apply', 'id_wh', 'id_whi', 'rm'], (o) => o.fg_tran === 'IM'),
  quot: table('g_quot', ['no_qt', 'id_cust', 'dt_expire', ...HEAD_COLS]),
  quots: table('g_quots', ['no_qt', ...LINE_COLS]),
  so: table('g_so', ['no_so', 'id_cust', ...HEAD_COLS]),
  sos: table('g_sos', ['no_so', ...LINE_COLS]),
  po: table('p_po', ['no_po', 'id_vend', 'dt_expire', ...HEAD_COLS]),
  pos: table('p_pos', ['no_po', ...LINE_COLS]),
  rc: table('f_rc', ['no_rc', 'id_tran', 'dt_apply', 'am_recv', 'am_r', 'am_cash', 'rm', 'rm1', 'update_user']),
  rcs: table('f_rcs', ['no_rc', 'nm_payment', 'ty_chk']),
  ars: table('f_ars', ['no_rc', 'no_sm', 'am_r']),
  py: table('f_py', ['no_py', 'id_tran', 'dt_apply', 'am_pay', 'am_r', 'rm', 'rm1', 'update_user']),
};
console.log(`歷史：銷貨 ${H.sm.length}、進貨 ${H.piq.length}、調撥 ${H.tran.length}、報價 ${H.quot.length}、訂單 ${H.so.length}、採購 ${H.po.length}、收款 ${H.rc.length}、付款 ${H.py.length}`);
const groupBy = (rows, key) => { const m = new Map(); for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };

const s = (v) => { if (v === null || v === undefined) return null; const t = String(v).trim(); return t === '' ? null : t; };
const n = (v) => { const x = Number(v); return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0; };
const date = (v) => (/^\d{8}$/.test(v || '') ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)} 00:00:00` : null);
const day = (v) => (/^\d{8}$/.test(v || '') ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);

/* ---------- 報告 ---------- */
const report = { negative: [], missingImage: [], skippedStock: [], orphanStock: [], other: [], deactivated: [] };

/* ---------- 圖片索引（不分大小寫） ---------- */
const imageIndex = new Map();
if (imageDir) {
  for (const f of fs.readdirSync(imageDir)) imageIndex.set(f.toLowerCase(), f);
  console.log(`圖片資料夾 ${imageDir}：${imageIndex.size} 個檔案`);
}
const LEGACY_DIR = path.join(UPLOAD_DIR, 'legacy');
fs.mkdirSync(LEGACY_DIR, { recursive: true });
const copied = new Map(); // 原檔名(小寫) → /uploads/legacy/xxx
const usedNames = new Set();
function importImage(ref) {
  if (!imageDir || !s(ref)) return null;
  const base = ref.split(/[\\/]/).pop();
  const key = base.toLowerCase();
  if (copied.has(key)) return copied.get(key);
  const real = imageIndex.get(key);
  if (!real) return undefined; // 找不到
  const ext = path.extname(real).toLowerCase() || '.jpg';
  let safe = path.basename(real, path.extname(real)).replace(/[^\w.\-]+/g, '_').slice(0, 80) || 'img';
  let name = `${safe}${ext}`;
  for (let i = 2; usedNames.has(name.toLowerCase()); i++) name = `${safe}_${i}${ext}`;
  usedNames.add(name.toLowerCase());
  fs.copyFileSync(path.join(imageDir, real), path.join(LEGACY_DIR, name));
  const url = `/uploads/legacy/${name}`;
  copied.set(key, url);
  return url;
}

/* ---------- 匯入 ---------- */
const started = Date.now();
const result = tx(() => {
  // 倉庫
  const whId = {};
  for (const [code, w] of Object.entries(WAREHOUSE_MAP)) {
    const row = db.prepare('SELECT id FROM warehouses WHERE name = ?').get(w.name);
    if (row) {
      db.prepare('UPDATE warehouses SET alert = ?, sort = ?, active = 1 WHERE id = ?').run(w.alert, w.sort, row.id);
      whId[code] = row.id;
    } else {
      whId[code] = Number(db.prepare('INSERT INTO warehouses (name, sort, alert) VALUES (?, ?, ?)').run(w.name, w.sort, w.alert).lastInsertRowid);
    }
  }

  // 分類（舊系統的中類）
  const catName = new Map(T.gp1.map((g) => [`${g.ty_item1}|${g.ty_item2}`, s(g.nm_itemty2)]));
  const catId = new Map();
  const getCategory = (ty1, ty2) => {
    const name = catName.get(`${ty1}|${ty2}`);
    if (!name) return null;
    if (!catId.has(name)) {
      const ex = db.prepare('SELECT id FROM categories WHERE name = ?').get(name);
      catId.set(name, ex ? ex.id : Number(db.prepare('INSERT INTO categories (name) VALUES (?)').run(name).lastInsertRowid));
    }
    return catId.get(name);
  };

  // 品牌（舊系統的小類）
  const brandFull = new Map(T.gp2.map((g) => [`${g.ty_item1}|${g.ty_item2}|${g.ty_item3}`, s(g.nm_itemty3)]));
  const brandByCode = new Map();
  for (const g of T.gp2) if (!brandByCode.has(g.ty_item3) && s(g.nm_itemty3)) brandByCode.set(g.ty_item3, s(g.nm_itemty3));
  const getBrand = (it) => (s(it.ty_item3)
    ? brandFull.get(`${it.ty_item1}|${it.ty_item2}|${it.ty_item3}`) || brandByCode.get(it.ty_item3) || it.ty_item3
    : null);

  // 供應商
  const vendId = new Map();
  const insVend = db.prepare(`INSERT INTO suppliers (code, name, contact, phone, address, tax_id, note, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)`);
  for (const v of T.vend) {
    const name = s(v.nm_c) || s(v.nm_cs) || v.id_vend;
    const note = [s(v.nm_ceng) && `英文名：${s(v.nm_ceng)}`, s(v.nm_brand) && `廠牌：${s(v.nm_brand)}`, s(v.rm)].filter(Boolean).join('\n') || null;
    const id = insVend.run(v.id_vend, name, s(v.nm_contact) || s(v.nm_ceo), s(v.nn_tel) || s(v.nn_tel2), s(v.ar_cmpy), s(v.nn_cmpny), note).lastInsertRowid;
    vendId.set(v.id_vend, Number(id));
  }

  // 客戶
  const insCust = db.prepare(`INSERT INTO customers (code, name, contact, phone, address, tax_id, note, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')))`);
  let custCount = 0;
  const custId = new Map();
  for (const c of T.cust) {
    const name = s(c.nm_c) || s(c.nm_cs) || c.id_cust;
    const phone = [s(c.nn_cell), s(c.nn_tel) !== s(c.nn_cell) ? s(c.nn_tel) : null].filter(Boolean).join(' / ') || null;
    const note = [s(c.ar_email) && s(c.ar_email) !== '\\' && `Email：${s(c.ar_email)}`, s(c.rm)].filter(Boolean).join('\n') || null;
    const id = insCust.run(c.id_cust, name, s(c.nm_contact) || s(c.nm_ceo), phone, s(c.ar_dlv) || s(c.ar_cmpy) || s(c.ar_invo),
      s(c.nn_cmpny), note, c.fg_active === '2' ? 0 : 1, date(c.dt_create)).lastInsertRowid;
    custId.set(c.id_cust, Number(id));
    custCount++;
  }

  // 商品
  const insItem = db.prepare(`INSERT INTO products
    (internal_sku, supplier_sku, supplier_id, name, category_id, brand, unit,
     cost_price, std_cost, last_cost, avg_cost, sale_price, list_price, wholesale_price,
     image_path, note, active, last_in_date, last_out_date, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')))`);
  const itemId = new Map();
  const seenSku = new Set();
  let withImage = 0;
  for (const it of T.item) {
    const sku = s(it.id_item);
    if (!sku) { report.other.push({ 項目: '商品', 代號: '', 說明: '產品代號空白，未匯入', 內容: s(it.nm_item) }); continue; }
    if (seenSku.has(sku.toLowerCase())) {
      report.other.push({ 項目: '商品', 代號: sku, 說明: '產品代號只差大小寫、與其他商品重複，未匯入', 內容: s(it.nm_item) });
      continue;
    }
    seenSku.add(sku.toLowerCase());
    let image = null;
    if (s(it.ar_itembmp)) {
      image = importImage(it.ar_itembmp);
      if (image === undefined) {
        report.missingImage.push({ 內部料號: sku, 品名: s(it.nm_item), 舊圖檔: it.ar_itembmp });
        image = null;
      } else if (image) withImage++;
    }
    const supplierId = s(it.id_vend) ? vendId.get(it.id_vend) ?? null : null;
    if (s(it.id_vend) && !supplierId) report.other.push({ 項目: '商品', 代號: sku, 說明: `主供應商代號 ${it.id_vend} 在供應商資料中找不到`, 內容: '' });
    const note = [s(it.nm_spec2) && `英文品名：${s(it.nm_spec2)}`, s(it.rm)].filter(Boolean).join('\n') || null;
    const id = insItem.run(
      sku, s(it.nn_item_vend), supplierId, s(it.nm_item) || s(it.nm_spec) || sku,
      getCategory(it.ty_item1, it.ty_item2), getBrand(it), s(it.um),
      n(it.pr_pstd), n(it.pr_cstd), n(it.pr_p), n(it.pr_cavg), n(it.pr_gr), n(it.pr_i), n(it.pr_gs1),
      image, note, it.fg_active === '1' ? 1 : 0, day(it.dt_piq), day(it.dt_gs), date(it.dt_create),
    ).lastInsertRowid;
    itemId.set(sku, Number(id));
  }

  // 庫存
  const expected = {};
  let stockRows = 0;
  for (const w of T.whs) {
    const qty = Number.parseInt(w.qt_oh || '0', 10) || 0;
    if (qty === 0) continue;
    const pid = itemId.get(s(w.id_item));
    if (!pid) { report.orphanStock.push({ 倉庫: w.id_wh, 產品代號: w.id_item, 品名: s(w.nm_item), 數量: qty }); continue; }
    const target = whId[w.id_wh];
    if (!target) { report.skippedStock.push({ 舊倉庫: w.id_wh, 產品代號: w.id_item, 品名: s(w.nm_item), 數量: qty }); continue; }
    if (qty < 0) {
      report.negative.push({ 倉庫: WAREHOUSE_MAP[w.id_wh].name, 內部料號: w.id_item, 品名: s(w.nm_item), 舊系統庫存: qty, 匯入後: 0 });
      continue;
    }
    changeStock({ productId: pid, warehouseId: target, delta: qty, type: 'adjust', note: IMPORT_NOTE, username: '系統匯入' });
    expected[w.id_wh] = (expected[w.id_wh] || 0) + qty;
    stockRows++;
  }

  // 自動停用：零庫存，且最近進出貨日（都沒有就看建檔日）早於 N 年前
  let deactivated = 0;
  if (inactiveYears > 0) {
    const d = new Date();
    d.setFullYear(d.getFullYear() - inactiveYears);
    const cutoff = d.toISOString().slice(0, 10);
    const lastAct = `COALESCE(NULLIF(MAX(COALESCE(last_in_date, ''), COALESCE(last_out_date, '')), ''), substr(created_at, 1, 10))`;
    const stale = db.prepare(`SELECT id, internal_sku, name, last_in_date, last_out_date, substr(created_at, 1, 10) AS created
      FROM products WHERE active = 1 AND stock = 0 AND ${lastAct} < ?`).all(cutoff);
    const off = db.prepare(`UPDATE products SET active = 0,
      note = CASE WHEN note IS NULL OR note = '' THEN ?1 ELSE note || char(10) || ?1 END WHERE id = ?2`);
    for (const p of stale) {
      off.run(`匯入時自動停用：零庫存且超過 ${inactiveYears} 年沒有進出貨`, p.id);
      report.deactivated.push({ 內部料號: p.internal_sku, 品名: p.name, 最近進貨日: p.last_in_date, 最近出貨日: p.last_out_date, 建檔日: p.created });
    }
    deactivated = stale.length;
  }

  /* ================= 歷史單據（不影響庫存） ================= */
  const hist = { sales: 0, salesLines: 0, purchases: 0, purchaseLines: 0, transfers: 0, quotes: 0, custOrders: 0, supplyOrders: 0,
    receipts: 0, payments: 0, zeroQty: 0, placeholderItems: 0, placeholderCust: 0, placeholderVend: 0 };

  // 其他舊倉庫（三重倉、瑕疵倉…）建成「停用」倉庫，只用來顯示歷史單據
  const oldWhName = new Map(T.wh.map((w) => [w.id_wh, s(w.nm_wh)]));
  const getWh = (code) => {
    if (!s(code)) return null;
    if (!whId[code]) {
      const name = oldWhName.get(code) || `舊倉 ${code}`;
      const ex = db.prepare('SELECT id FROM warehouses WHERE name = ?').get(name);
      whId[code] = ex ? ex.id : Number(db.prepare('INSERT INTO warehouses (name, sort, alert, active) VALUES (?, 90, 0, 0)').run(name).lastInsertRowid);
    }
    return whId[code];
  };

  // 找不到的商品 / 客戶 / 供應商：建立停用的佔位資料，讓歷史單據能完整保留
  const itemLower = new Map([...itemId].map(([k, v]) => [k.toLowerCase(), v]));
  const insPlaceholderItem = db.prepare(`INSERT INTO products (internal_sku, name, unit, active, note) VALUES (?, ?, ?, 0, '舊系統已刪除的商品（匯入歷史單據時建立）')`);
  const getItem = (code, name, unit) => {
    const k = s(code);
    if (!k) return null;
    let id = itemLower.get(k.toLowerCase());
    if (!id) {
      id = Number(insPlaceholderItem.run(k, s(name) || k, s(unit)).lastInsertRowid);
      itemLower.set(k.toLowerCase(), id);
      hist.placeholderItems++;
    }
    return id;
  };
  const insPlaceholderCust = db.prepare(`INSERT INTO customers (code, name, phone, active, note) VALUES (?, ?, ?, 0, '舊系統已刪除的客戶（匯入歷史單據時建立）')`);
  const getCust = (code, name, phone) => {
    const k = s(code) || 'PUBLIC';
    if (!custId.has(k)) {
      custId.set(k, Number(insPlaceholderCust.run(k, s(name) || (k === 'PUBLIC' ? '散客' : k), s(phone)).lastInsertRowid));
      hist.placeholderCust++;
    }
    return custId.get(k);
  };
  const insPlaceholderVend = db.prepare(`INSERT INTO suppliers (code, name, active, note) VALUES (?, ?, 0, '舊系統已刪除的供應商（匯入歷史單據時建立）')`);
  const getVend = (code) => {
    const k = s(code) || '未知';
    if (!vendId.has(k)) {
      vendId.set(k, Number(insPlaceholderVend.run(k, k).lastInsertRowid));
      hist.placeholderVend++;
    }
    return vendId.get(k);
  };

  const RCV = { 1: 'cash', 4: 'cash', 5: 'card', 7: 'remit', 2: 'check', 3: 'credit', B: 'credit', 8: 'credit', 6: 'remit' };
  const RCV_CREDIT = { 1: 'credit' }; // 收現(應收) = 月結 / 之後收
  const PAY = { 1: 'credit', 2: 'check', 4: 'cash', 7: 'remit', 6: 'remit' };
  // 數量：qt_apply 為 0 時（例如調撥明細）改用 qt_tran
  const qtyOf = (l) => (Number.parseInt(l.qt_apply || '0', 10) || 0) || (Number.parseInt(l.qt_tran || '0', 10) || 0);
  const majority = (codes) => {
    const m = {};
    codes.filter(Boolean).forEach((c) => { m[c] = (m[c] || 0) + 1; });
    return Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0] || 'A';
  };
  const noteOf = (...parts) => parts.filter(Boolean).join('\n') || null;

  // 報價單 / 客戶訂單 / 採購單（先建，銷貨與進貨明細要連回來）
  const quoteId = new Map(); const quoteItemId = new Map();
  {
    const lines = groupBy(H.quots, 'no_qt');
    const insH = db.prepare(`INSERT INTO quotes (order_no, customer_id, order_date, valid_until, status, total, note, legacy, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const insL = db.prepare('INSERT INTO quote_items (order_id, product_id, qty, price, done_qty, note) VALUES (?, ?, ?, ?, ?, ?)');
    const todayKey = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    for (const h of H.quot) {
      const ls = (lines.get(h.no_qt) || []).filter((l) => qtyOf(l) > 0);
      if (!ls.length) continue;
      const status = h.fg_closs === 'Y' || (h.dt_expire || '') < todayKey ? 'closed' : 'open';
      const id = Number(insH.run(h.no_qt, getCust(h.id_cust, h.nm_invo, h.nn_cell || h.nn_tel), day(h.dt_apply), day(h.dt_expire), status,
        n(h.am_sum), s(h.rm), s(h.update_user) || '舊系統').lastInsertRowid);
      quoteId.set(h.no_qt, id);
      for (const l of ls) {
        const q = qtyOf(l);
        const iid = Number(insL.run(id, getItem(l.id_item, l.nm_item, l.um), q, n(l.pr_g) || n(n(l.am_sum) / q), status === 'closed' ? q : 0, s(l.rm)).lastInsertRowid);
        quoteItemId.set(`${h.no_qt}|${l.no_seq}`, iid);
      }
      hist.quotes++;
    }
  }
  const custOrderId = new Map(); const custOrderItemId = new Map();
  {
    const lines = groupBy(H.sos, 'no_so');
    const insH = db.prepare(`INSERT INTO cust_orders (order_no, customer_id, warehouse_id, order_date, status, total, note, src_order_id, legacy, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const insL = db.prepare('INSERT INTO cust_order_items (order_id, product_id, qty, price, done_qty, src_item_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const h of H.so) {
      const ls = (lines.get(h.no_so) || []).filter((l) => qtyOf(l) > 0);
      if (!ls.length) continue;
      const srcNo = ls.find((l) => l.no_org)?.no_org;
      const id = Number(insH.run(h.no_so, getCust(h.id_cust, h.nm_invo, h.nn_cell || h.nn_tel), getWh(majority(ls.map((l) => l.id_wh))),
        day(h.dt_apply), h.fg_closs === 'Y' ? 'closed' : 'open', n(h.am_sum), noteOf(s(h.rm), s(h.ar_dlv) && `送貨地址：${s(h.ar_dlv)}`),
        quoteId.get(srcNo) ?? null, s(h.update_user) || '舊系統').lastInsertRowid);
      custOrderId.set(h.no_so, id);
      for (const l of ls) {
        const q = qtyOf(l);
        const iid = Number(insL.run(id, getItem(l.id_item, l.nm_item, l.um), q, n(l.pr_g) || n(n(l.am_sum) / q),
          Math.min(q, Number.parseInt(l.qt_dlv || '0', 10) || 0), quoteItemId.get(`${l.no_org}|${l.no_org_seq}`) ?? null, s(l.rm)).lastInsertRowid);
        custOrderItemId.set(`${h.no_so}|${l.no_seq}`, iid);
      }
      hist.custOrders++;
    }
  }
  const supplyOrderId = new Map(); const supplyOrderItemId = new Map();
  {
    const lines = groupBy(H.pos, 'no_po');
    const insH = db.prepare(`INSERT INTO supply_orders (order_no, supplier_id, warehouse_id, order_date, due_date, status, total, note, legacy, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const insL = db.prepare('INSERT INTO supply_order_items (order_id, product_id, qty, price, done_qty, note) VALUES (?, ?, ?, ?, ?, ?)');
    for (const h of H.po) {
      const ls = (lines.get(h.no_po) || []).filter((l) => qtyOf(l) > 0);
      if (!ls.length) continue;
      const fx = s(h.id_crncy) && h.id_crncy !== 'NTD' ? `原幣 ${h.id_crncy}，匯率 ${h.ri_exchg}` : null;
      const id = Number(insH.run(h.no_po, getVend(h.id_vend), getWh(majority(ls.map((l) => l.id_wh)) || 'A'), day(h.dt_apply), day(h.dt_expire),
        h.fg_closs === 'Y' ? 'closed' : 'open', n(h.am_sum), noteOf(s(h.rm), fx), s(h.update_user) || '舊系統').lastInsertRowid);
      supplyOrderId.set(h.no_po, id);
      for (const l of ls) {
        const q = qtyOf(l);
        const iid = Number(insL.run(id, getItem(l.id_item, l.nm_item, l.um), q, n(n(l.am_local || l.am_sum) / q),
          Math.min(q, Number.parseInt(l.qt_dlv || '0', 10) || 0), s(l.rm)).lastInsertRowid);
        supplyOrderItemId.set(`${h.no_po}|${l.no_seq}`, iid);
      }
      hist.supplyOrders++;
    }
  }

  // 銷貨單 / 進貨單
  const salesId = new Map(); const purchaseId = new Map();
  const importTrade = (kind) => {
    const isSale = kind === 'sale';
    const heads = isSale ? H.sm : H.piq;
    const lines = groupBy(isSale ? H.sms : H.piqs, isSale ? 'no_sm' : 'no_piq');
    const table = isSale ? 'sales_orders' : 'purchase_orders';
    const fk = isSale ? 'customer_id' : 'supplier_id';
    const insH = db.prepare(`INSERT INTO ${table}
      (order_no, ${fk}, warehouse_id, order_date, status, total, tax_amount, paid_amount, payment_method, note, src_order_id, legacy, created_by, created_at, confirmed_at)
      VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`);
    const insL = db.prepare(`INSERT INTO ${isSale ? 'sales_items' : 'purchase_items'} (order_id, product_id, qty, price, warehouse_id, src_item_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const srcItems = isSale ? custOrderItemId : supplyOrderItemId;
    const srcOrders = isSale ? custOrderId : supplyOrderId;
    for (const h of heads) {
      const no = isSale ? h.no_sm : h.no_piq;
      const ls = (lines.get(no) || []).filter((l) => { const ok = qtyOf(l) !== 0; if (!ok) hist.zeroQty++; return ok; });
      const whCode = isSale ? majority(ls.map((l) => l.id_wh)) : (s(h.id_wh) || majority(ls.map((l) => l.id_wh)));
      const headWh = getWh(whCode);
      const lineTotal = ls.reduce((sum, l) => sum + n(isSale ? l.am_sum : (l.am_local ?? l.am_sum)), 0);
      const total = n(isSale ? (h.am_ar ?? h.am_sum) : (h.am_ap ?? h.am_local ?? h.am_sum)) || n(lineTotal);
      const open = h.dt_apply >= openCutoff && Math.abs(n(h.am_b)) > 0.5;
      const paid = open ? n(total - n(h.am_b)) : total;
      const method = isSale ? (RCV_CREDIT[h.fg_rcv] || RCV[h.fg_rcv] || 'cash') : (PAY[h.fg_pay] || 'credit');
      const fx = !isSale && s(h.id_crncy) && h.id_crncy !== 'NTD' ? `原幣 ${h.id_crncy}，匯率 ${h.ri_exchg}` : null;
      const ret = !isSale && h.fg_piq === 'PT' ? '進貨退出' : null;
      const srcNo = ls.find((l) => l.no_org && srcOrders.has(l.no_org))?.no_org;
      const party = isSale ? getCust(h.id_cust, h.nm_invo, h.nn_cell || h.nn_tel) : getVend(h.id_vend);
      const d = day(h.dt_apply);
      const id = Number(insH.run(no, party, headWh, d, total, n(h.am_tax), paid, method,
        noteOf(ret, s(h.rm), isSale && s(h.ar_dlv) && `送貨地址：${s(h.ar_dlv)}`, fx),
        srcNo ? srcOrders.get(srcNo) : null, s(h.update_user) || '舊系統', `${d} 00:00:00`, `${d} 00:00:00`).lastInsertRowid);
      (isSale ? salesId : purchaseId).set(no, id);
      for (const l of ls) {
        const q = qtyOf(l);
        const amt = n(isSale ? l.am_sum : (l.am_local ?? l.am_sum));
        const price = Math.abs(n(amt / q)) || n(isSale ? l.pr_g : l.pr_p);
        const lw = getWh(l.id_wh);
        insL.run(id, getItem(l.id_item, l.nm_item, l.um), q, price, lw && lw !== headWh ? lw : null,
          srcItems.get(`${l.no_org}|${l.no_org_seq}`) ?? null, noteOf(l.fg_free === 'Y' && '贈品', s(l.rm)));
        isSale ? hist.salesLines++ : hist.purchaseLines++;
      }
      isSale ? hist.sales++ : hist.purchases++;
    }
  };
  importTrade('sale');
  importTrade('purchase');

  // 調撥單（撥出 IM）
  {
    const lines = groupBy(H.trans, 'no_tran');
    const insH = db.prepare(`INSERT INTO transfer_orders (order_no, from_warehouse_id, to_warehouse_id, order_date, status, note, legacy, created_by, confirmed_at)
      VALUES (?, ?, ?, ?, 'confirmed', ?, 1, ?, ?)`);
    const insL = db.prepare('INSERT INTO transfer_items (order_id, product_id, qty) VALUES (?, ?, ?)');
    for (const h of H.tran) {
      const ls = (lines.get(h.no_tran) || []).filter((l) => Math.abs(qtyOf(l)) > 0);
      const from = getWh(h.id_wh || ls[0]?.id_wh);
      const to = getWh(h.id_whi || ls[0]?.id_whi);
      if (!ls.length || !from || !to || from === to) continue;
      const d = day(h.dt_tran);
      const id = Number(insH.run(h.no_tran, from, to, d, s(h.rm), s(h.update_user) || '舊系統', `${d} 00:00:00`).lastInsertRowid);
      for (const l of ls) insL.run(id, getItem(l.id_item, l.nm_item, null), Math.abs(qtyOf(l)));
      hist.transfers++;
    }
  }

  // 收款單 / 付款單（歷史紀錄；未收付餘額以單據上的金額為準）
  {
    const pay = new Map(); for (const r of H.rcs) if (!pay.has(r.no_rc) && s(r.nm_payment)) pay.set(r.no_rc, r.nm_payment);
    const allocs = groupBy(H.ars, 'no_rc');
    const METHOD = { 現金: 'cash', 信用卡: 'card', 匯款: 'remit', 支票: 'check' };
    const insH = db.prepare(`INSERT INTO receipts (receipt_no, customer_id, receipt_date, method, amount, legacy, note, created_by)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`);
    const insA = db.prepare('INSERT INTO receipt_allocations (receipt_id, order_id, amount) VALUES (?, ?, ?)');
    for (const h of H.rc) {
      const amount = n(h.am_recv) || n(h.am_r) || n(h.am_cash);
      const al = (allocs.get(h.no_rc) || []).map((a) => ({ oid: salesId.get(a.no_sm), amt: n(a.am_r) })).filter((a) => a.oid && a.amt);
      if (!al.length && salesId.has(h.rm1)) al.push({ oid: salesId.get(h.rm1), amt: amount });
      const linked = al[0] && db.prepare('SELECT payment_method FROM sales_orders WHERE id = ?').get(al[0].oid);
      const method = METHOD[pay.get(h.no_rc)] || linked?.payment_method || 'cash';
      const id = Number(insH.run(h.no_rc, getCust(h.id_tran), day(h.dt_apply), method, amount, s(h.rm), s(h.update_user) || '舊系統').lastInsertRowid);
      al.forEach((a) => insA.run(id, a.oid, a.amt));
      hist.receipts++;
    }
    const insPH = db.prepare(`INSERT INTO payments (receipt_no, supplier_id, receipt_date, method, amount, legacy, note, created_by)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`);
    const insPA = db.prepare('INSERT INTO payment_allocations (receipt_id, order_id, amount) VALUES (?, ?, ?)');
    for (const h of H.py) {
      const amount = n(h.am_pay) || n(h.am_r);
      const oid = purchaseId.get(s(h.rm1));
      const linked = oid && db.prepare('SELECT payment_method FROM purchase_orders WHERE id = ?').get(oid);
      const id = Number(insPH.run(h.no_py, getVend(h.id_tran), day(h.dt_apply), linked?.payment_method || 'remit', amount, s(h.rm), s(h.update_user) || '舊系統').lastInsertRowid);
      if (oid) insPA.run(id, oid, amount);
      hist.payments++;
    }
  }

  db.prepare('INSERT INTO audit_logs (username, action, detail) VALUES (?, ?, ?)').run(
    '系統匯入', '匯入舊系統資料', `${path.basename(dumpFile)}：商品 ${itemId.size}、供應商 ${vendId.size}、客戶 ${custCount}、庫存 ${stockRows} 筆、自動停用 ${deactivated} 項；`
      + `歷史銷貨 ${hist.sales}、進貨 ${hist.purchases}、調撥 ${hist.transfers}、報價 ${hist.quotes}、訂單 ${hist.custOrders}、採購 ${hist.supplyOrders}、收款 ${hist.receipts}、付款 ${hist.payments}`);

  return { whId, expected, items: itemId.size, vend: vendId.size, cust: custCount, stockRows, withImage, categories: catId.size, deactivated, hist };
});

/* ---------- 核對 ---------- */
console.log(`\n匯入完成（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
console.log(`商品 ${result.items}（有圖片 ${result.withImage}，圖檔 ${copied.size} 個）、分類 ${result.categories}、供應商 ${result.vend}、客戶 ${result.cust}`);
const activeNow = db.prepare('SELECT COUNT(*) AS c FROM products WHERE active = 1').get().c;
console.log(`自動停用 ${result.deactivated} 項（零庫存且超過 ${inactiveYears} 年沒有進出貨），目前啟用 ${activeNow} 項`);
let ok = true;
for (const [code, w] of Object.entries(WAREHOUSE_MAP)) {
  const got = db.prepare('SELECT COALESCE(SUM(qty),0) AS s, COUNT(*) AS c FROM product_stocks WHERE warehouse_id = ? AND qty > 0').get(result.whId[code]);
  const exp = result.expected[code] || 0;
  const same = got.s === exp;
  ok &&= same;
  console.log(`  ${w.name.padEnd(8)} 品項 ${String(got.c).padStart(6)}  數量 ${String(got.s).padStart(7)}  舊系統（正數合計）${String(exp).padStart(7)}  ${same ? '✓ 一致' : '✗ 不一致'}`);
}
const hh = result.hist;
console.log(`歷史單據：銷貨 ${hh.sales}（明細 ${hh.salesLines}）、進貨 ${hh.purchases}（明細 ${hh.purchaseLines}）、調撥 ${hh.transfers}、`
  + `報價 ${hh.quotes}、客戶訂單 ${hh.custOrders}、採購 ${hh.supplyOrders}、收款 ${hh.receipts}、付款 ${hh.payments}`);
console.log(`  數量為 0 略過的明細 ${hh.zeroQty}；建立停用的佔位資料：商品 ${hh.placeholderItems}、客戶 ${hh.placeholderCust}、供應商 ${hh.placeholderVend}`);
const bal = (t) => db.prepare(`SELECT COUNT(*) AS c, COUNT(DISTINCT ${t === 'sales_orders' ? 'customer_id' : 'supplier_id'}) AS p,
  ROUND(COALESCE(SUM(total - paid_amount), 0)) AS s FROM ${t} WHERE status = 'confirmed' AND ABS(total - paid_amount) > 0.005`).get();
const ar = bal('sales_orders');
const ap = bal('purchase_orders');
console.log(`帳款（保留 ${openCutoff.slice(0, 4)}/${openCutoff.slice(4, 6)}/01 之後的未收付）：應收 ${ar.c} 張 / ${ar.p} 個客戶 / ${ar.s.toLocaleString()}；應付 ${ap.c} 張 / ${ap.p} 家 / ${ap.s.toLocaleString()}`);
console.log(`負庫存改成 0：${report.negative.length} 筆；找不到圖片：${report.missingImage.length} 筆；未對應倉庫的庫存：${report.skippedStock.length} 筆；其他：${report.other.length + report.orphanStock.length} 筆`);

/* ---------- 匯入報告 ---------- */
const wb = new ExcelJS.Workbook();
const sheet = (title, rows) => {
  const ws = wb.addWorksheet(title);
  if (!rows.length) { ws.addRow(['（無）']); return; }
  const keys = Object.keys(rows[0]);
  ws.columns = keys.map((k) => ({ header: k, key: k, width: Math.max(12, k.length * 2 + 4) }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
};
sheet('摘要', [
  { 項目: '來源', 內容: path.basename(dumpFile) },
  { 項目: '商品', 內容: result.items },
  { 項目: '有圖片的商品', 內容: result.withImage },
  { 項目: `自動停用（零庫存且超過 ${inactiveYears} 年沒進出貨）`, 內容: result.deactivated },
  { 項目: '目前啟用商品', 內容: activeNow },
  { 項目: '供應商', 內容: result.vend },
  { 項目: '客戶', 內容: result.cust },
  { 項目: '庫存數量核對', 內容: ok ? '一致' : '不一致，請檢查' },
  { 項目: '歷史銷貨單', 內容: hh.sales },
  { 項目: '歷史進貨單', 內容: hh.purchases },
  { 項目: '歷史調撥單', 內容: hh.transfers },
  { 項目: '報價單 / 客戶訂單 / 採購單', 內容: `${hh.quotes} / ${hh.custOrders} / ${hh.supplyOrders}` },
  { 項目: '收款單 / 付款單', 內容: `${hh.receipts} / ${hh.payments}` },
  { 項目: `應收（${openCutoff.slice(0, 4)}/${openCutoff.slice(4, 6)} 起未收）`, 內容: `${ar.c} 張，${ar.s}` },
  { 項目: `應付（${openCutoff.slice(0, 4)}/${openCutoff.slice(4, 6)} 起未付）`, 內容: `${ap.c} 張，${ap.s}` },
  { 項目: '佔位資料（舊系統已刪除）', 內容: `商品 ${hh.placeholderItems}、客戶 ${hh.placeholderCust}、供應商 ${hh.placeholderVend}` },
]);
sheet('負庫存改為0（需盤點）', report.negative);
sheet('自動停用的商品', report.deactivated);
sheet('找不到圖片', report.missingImage);
sheet('未對應倉庫的庫存', report.skippedStock);
sheet('其他問題', [...report.other, ...report.orphanStock.map((o) => ({ 項目: '庫存', 代號: o.產品代號, 說明: `商品資料中找不到，倉庫 ${o.倉庫} 數量 ${o.數量} 未匯入`, 內容: o.品名 }))]);
const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
const reportFile = path.join(DATA_DIR, `匯入報告_${stamp}.xlsx`);
await wb.xlsx.writeFile(reportFile);
console.log(`\n匯入報告：${reportFile}`);
process.exit(ok ? 0 : 2);
