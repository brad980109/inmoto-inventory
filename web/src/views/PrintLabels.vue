<template>
  <div class="labels-page" v-loading="loading">
    <!-- 設定區（列印時隱藏） -->
    <div class="toolbar no-print">
      <div class="bar-head">
        <h2>列印條碼標籤 <small>50 × 30 mm</small></h2>
        <div class="actions">
          <span class="lbl">標籤日期</span>
          <el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false" style="width: 150px" />
          <el-button type="primary" icon="Printer" :disabled="!total" @click="doPrint">列印 {{ total }} 張</el-button>
        </div>
      </div>
      <el-button v-if="!showAdj" link type="info" size="small" class="adj-link" @click="showAdj = true">印出來方向或大小不對？</el-button>
      <div v-else class="adjust">
        <span class="lbl">列印方向</span>
        <el-radio-group v-model="rot" size="small">
          <el-radio-button value="0">不轉</el-radio-button>
          <el-radio-button value="90">轉 90°</el-radio-button>
          <el-radio-button value="270">轉 270°</el-radio-button>
        </el-radio-group>
        <span class="lbl">縮放</span><el-input-number v-model="adj.scale" :min="50" :max="150" :step="1" size="small" style="width: 100px" /><span class="lbl">%</span>
        <span class="lbl">往右</span><el-input-number v-model="adj.dx" :min="-10" :max="10" :step="0.5" :precision="1" size="small" style="width: 100px" /><span class="lbl">mm</span>
        <span class="lbl">往下</span><el-input-number v-model="adj.dy" :min="-10" :max="10" :step="0.5" :precision="1" size="small" style="width: 100px" /><span class="lbl">mm</span>
        <el-button size="small" link type="primary" @click="rot = '0'; Object.assign(adj, { scale: 100, dx: 0, dy: 0 })">全部還原</el-button>
      </div>
      <div v-if="source" class="src">來源：{{ source }}</div>
      <el-alert v-if="notice" :title="notice" type="warning" :closable="false" show-icon style="margin-bottom: 8px" />
      <el-table :data="rows" size="small" border max-height="360">
        <el-table-column label="內部料號" prop="p.internal_sku" min-width="160" />
        <el-table-column label="品名" prop="p.name" min-width="170" show-overflow-tooltip />
        <el-table-column label="定價" width="80" align="right">
          <template #default="{ row }">{{ price(row.p) }}</template>
        </el-table-column>
        <el-table-column label="編號（一張一個號）" min-width="260">
          <template #default="{ row }">
            <div v-if="row.units.length" class="serial-pick">
              <el-checkbox-group v-model="row.picked" size="small">
                <el-checkbox-button v-for="u in row.units" :key="u.serial" :value="u.serial">
                  {{ fmtSerial(u.serial) }}<small v-if="u.note">{{ u.note }}</small>
                </el-checkbox-button>
              </el-checkbox-group>
              <el-button v-if="row.units.length > 1" link type="primary" size="small" @click="toggleAll(row)">{{ row.picked.length === row.units.length ? '全不選' : '全選' }}</el-button>
            </div>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="00000 舊貨張數" width="140" align="center">
          <template #default="{ row }"><el-input-number v-model="row.oldQty" :min="0" :max="999" size="small" style="width: 110px" /></template>
        </el-table-column>
      </el-table>
      <div class="tip">
        新進貨的商品每一個都有自己的編號，條碼內容是「料號.編號」，掃了就知道賣的是哪一個。舊貨（00000）的條碼不帶編號。<br />
        <b>每台電腦第一次列印前（設一次就好）：</b>Windows「印表機與掃描器」→ TSC TTP-343 →「列印喜好設定」→ 新增紙張 50 × 30 mm、方向直向，設為預設。
        列印視窗確認紙張大小是 50x30、邊界「無」、縮放「預設值」。之後直接按「列印」就好。
      </div>
    </div>

    <!-- 標籤（螢幕上放大預覽，列印時每張一頁） -->
    <div class="sheet" :class="`rot-${rot}`" :style="adjStyle">
      <div v-for="l in labels" :key="l.key" class="label-page"><div class="label">
        <div class="l-top">
          <span class="brandmark"><img src="/brand/inmoto-mark.png" alt="" />INMOTO</span>
          <span class="l-date">{{ dateCode }}</span>
        </div>
        <svg class="l-bar" :ref="(el) => drawBarcode(el, l.code)"></svg>
        <div class="l-sku" :class="{ 'has-serial': l.serial }">
          <span :style="skuStyle(l)">{{ l.p.internal_sku }}</span>
          <b v-if="l.serial" class="l-serial">編號 {{ fmtSerial(l.serial) }}</b>
        </div>
        <div class="l-mid">
          <span class="l-brand"><img src="/brand/inmoto-mark.png" alt="" />{{ l.p.brand }} {{ l.p.supplier_sku }}</span>
          <span class="l-price">{{ price(l.p) }}</span>
        </div>
        <div class="l-name">{{ l.p.name }}</div>
      </div></div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watchEffect } from 'vue';
import { useRoute } from 'vue-router';
import JsBarcode from 'jsbarcode';
import api from '../api';
import { useWarehouses } from '../stores/warehouses';

const route = useRoute();
const wh = useWarehouses();
const loading = ref(true);

// 列印方向：標籤機的紙是直著進紙的話，印出來會是直的，要把內容轉 90° 才會橫著印在標籤上
// 選擇會記在這台電腦，下次不用再選
const rot = ref(localStorage.getItem('label_rot2') || '0');
const pageStyle = document.createElement('style');
document.head.appendChild(pageStyle);
// 微調（縮放、偏移），一樣記在這台電腦
const adj = reactive({ scale: 100, dx: 0, dy: 0, ...JSON.parse(localStorage.getItem('label_adj2') || '{}') });
const showAdj = ref(rot.value !== '0' || adj.scale !== 100 || adj.dx !== 0 || adj.dy !== 0); // 有調過才展開
const adjStyle = computed(() => ({ '--s': adj.scale / 100, '--dx': `${adj.dx}mm`, '--dy': `${adj.dy}mm` }));
watchEffect(() => {
  localStorage.setItem('label_adj2', JSON.stringify(adj));
  localStorage.setItem('label_rot2', rot.value);
  const size = rot.value === '0' ? '50mm 30mm' : '30mm 50mm';
  pageStyle.textContent = `@media print { @page { size: ${size}; margin: 0 !important; } }`;
});
onUnmounted(() => pageStyle.remove());
const rows = ref([]); // { p: 商品, units: [{ serial, note }], picked: [serial], oldQty }
const source = ref('');
const notice = ref('');
const pad = (n) => String(n).padStart(2, '0');
const fmtSerial = (n) => String(n).padStart(5, '0');
const now = new Date();
const date = ref(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);

// 右上角日期：日 + 年 + 月（例：2026-12-03 → 03202612）
const dateCode = computed(() => {
  const [y, m, d] = (date.value || '').split('-');
  return y ? `${d}${y}${m}` : '';
});
// 每張標籤：有編號的條碼內容是「料號.00003」；舊貨（00000）只有料號
const labels = computed(() => rows.value.flatMap((r) => [
  ...[...r.picked].sort((a, b) => a - b).map((n) => ({ key: `${r.p.id}-${n}`, p: r.p, serial: n, code: `${r.p.internal_sku}.${fmtSerial(n)}` })),
  ...Array.from({ length: r.oldQty || 0 }, (_, i) => ({ key: `${r.p.id}-old-${i}`, p: r.p, serial: 0, code: r.p.internal_sku })),
]));
const total = computed(() => labels.value.length);
const price = (p) => {
  const v = Number(p.list_price) || Number(p.sale_price) || 0;
  return v ? `$${Math.round(v).toLocaleString('en-US')}` : '';
};
// 料號太長時把字縮小，整串都印得出來（旁邊要留位置給「編號 00003」）
function skuStyle(l) {
  if (!l.serial) return null;
  const mm = Math.min(2.4, 29 / (l.p.internal_sku.length * 0.62));
  return { fontSize: `${mm.toFixed(2)}mm` };
}
function toggleAll(row) {
  row.picked = row.picked.length === row.units.length ? [] : row.units.map((u) => u.serial);
}

function drawBarcode(el, text) {
  if (!el || !text || el.dataset.code === text) return;
  try {
    JsBarcode(el, text, { format: 'CODE128', displayValue: false, margin: 0, height: 40, width: 2 });
    // 讓條碼依標籤寬度縮放（保持向量，列印時不糊）
    el.setAttribute('viewBox', `0 0 ${el.getAttribute('width')} ${el.getAttribute('height')}`);
    el.setAttribute('preserveAspectRatio', 'none');
    el.removeAttribute('width');
    el.removeAttribute('height');
    el.removeAttribute('style');
    el.dataset.code = text;
  } catch { /* 料號含無法編碼的字元時就不畫 */ }
}

const loadProduct = (id) => api.get(`/products/${id}`);
const whName = (id) => wh.list.find((w) => w.id === id)?.name || '';

onMounted(async () => {
  try {
    await wh.load();
    const q = route.query;
    if (q.purchase) {
      // 進貨單：張數預設＝單據上的數量。有編號的全勾；沒有編號的部分（例如功能上線前確認的舊單）用 00000 補足
      const [o, u] = await Promise.all([api.get(`/purchases/${q.purchase}`), api.get(`/purchases/${q.purchase}/units`)]);
      source.value = `進貨單 ${o.order_no}（${o.party_name || ''}）`;
      if (u.status !== 'confirmed') notice.value = '這張進貨單還沒確認入庫，確認後才會產生編號。';
      const qtyBy = new Map();
      for (const it of o.items || []) if (it.qty > 0) qtyBy.set(it.product_id, (qtyBy.get(it.product_id) || 0) + Math.round(it.qty));
      const prods = await Promise.all([...qtyBy.keys()].map(loadProduct));
      rows.value = prods.map((p) => {
        const mine = u.units.filter((x) => x.product_id === p.id);
        return {
          p,
          units: mine.map((x) => ({ serial: x.serial, note: x.warehouse_id ? '' : '已賣出' })),
          picked: mine.map((x) => x.serial),
          oldQty: Math.max(0, qtyBy.get(p.id) - mine.length),
        };
      });
    } else if (q.product) {
      // 商品頁：列出目前在庫的編號讓你勾；舊貨（00000）填張數
      const [p, u] = await Promise.all([loadProduct(q.product), api.get(`/products/${q.product}/units`)]);
      const list = Object.entries(u.byWarehouse || {}).flatMap(([w, v]) => v.units.map((x) => ({ serial: x.serial, note: whName(Number(w)) })))
        .sort((a, b) => a.serial - b.serial);
      rows.value = [{ p, units: list, picked: [], oldQty: list.length ? 0 : Number(q.qty) || 1 }];
    }
  } finally {
    loading.value = false;
  }
});

function doPrint() { window.print(); }
</script>

<style scoped>
.labels-page { min-height: 100vh; background: #F1F1F1; padding: 20px; }
.toolbar { background: #fff; border-radius: 12px; padding: 16px 18px; max-width: 980px; margin: 0 auto 20px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.bar-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; gap: 12px; flex-wrap: wrap; }
.bar-head h2 { margin: 0; font-size: 18px; }
.bar-head small { color: #888; font-weight: normal; font-size: 13px; margin-left: 6px; }
.actions { display: flex; align-items: center; gap: 8px; }
.lbl { color: #666; font-size: 13px; }
.adj-link { margin-bottom: 8px; }
.adjust { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.src { color: #666; font-size: 13px; margin-bottom: 8px; }
.tip { margin-top: 10px; font-size: 12px; color: #8a6d3b; background: #FFF8E6; border-radius: 8px; padding: 8px 10px; }

.sheet { display: flex; flex-wrap: wrap; gap: 14px; justify-content: center; max-width: 980px; margin: 0 auto; }

/* 一張標籤 50 × 30 mm */
.label {
  width: 50mm; height: 30mm; box-sizing: border-box; padding: 1.5mm 2mm 1.2mm;
  background: #fff; color: #000; overflow: hidden;
  display: flex; flex-direction: column;
  font-family: Arial, "Microsoft JhengHei", sans-serif;
}
.l-top { display: flex; justify-content: space-between; align-items: center; height: 4mm; }
.brandmark { display: flex; align-items: center; gap: .8mm; font-weight: 900; font-size: 3mm; letter-spacing: .2mm; font-style: italic; }
.brandmark img { height: 3.8mm; }
.l-date { font-size: 2.4mm; font-weight: bold; letter-spacing: .1mm; }
.l-bar { display: block; width: 100%; height: 9.5mm; margin-top: .8mm; shape-rendering: crispEdges; }
.l-sku { text-align: center; font-size: 2.7mm; font-weight: bold; line-height: 3.3mm; letter-spacing: .15mm; white-space: nowrap; overflow: hidden; }
.l-sku.has-serial { display: flex; justify-content: space-between; align-items: baseline; gap: 1mm; text-align: left; font-size: 2.4mm; letter-spacing: 0; }
.l-sku.has-serial > span { overflow: hidden; }
.l-serial { font-size: 3.1mm; font-weight: 900; flex-shrink: 0; }
.serial-pick { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.serial-pick small { margin-left: 4px; opacity: .7; font-size: 11px; }
.l-mid { display: flex; justify-content: space-between; align-items: center; margin-top: .4mm; line-height: 3.6mm; }
.l-brand { display: flex; align-items: center; gap: .8mm; font-size: 2.5mm; font-weight: bold; white-space: nowrap; overflow: hidden; }
.l-brand img { height: 2.8mm; }
.l-price { font-size: 3.4mm; font-weight: 900; }
.l-name { font-size: 2.5mm; line-height: 3.2mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: bold; }

@media screen {
  .label-page { display: contents; }
  /* 螢幕預覽放大 2 倍比較好看清楚 */
  .label { zoom: 2; box-shadow: 0 1px 3px rgba(0,0,0,.15); border-radius: 1mm; }
}

@media print {
  .no-print { display: none !important; }
  .labels-page { padding: 0; background: #fff; min-height: 0; }
  .sheet { display: block; max-width: none; margin: 0; gap: 0; }
  .label-page { position: relative; width: 50mm; height: 30mm; overflow: hidden; page-break-after: always; break-after: page; }
  .label-page:last-child { page-break-after: auto; break-after: auto; }
  /* 轉向：每頁變成 30 × 50 mm，標籤內容轉 90° 放進去 */
  .rot-90 .label-page, .rot-270 .label-page { width: 30mm; height: 50mm; }
  /* 縮放以頁面中心為準，再加上偏移 */
  .label { position: absolute; top: 0; left: 0; transform-origin: top left; }
  .rot-0 .label {
    transform: translate(calc(var(--dx) + (1 - var(--s)) * 25mm), calc(var(--dy) + (1 - var(--s)) * 15mm)) scale(var(--s));
  }
  .rot-90 .label {
    transform: translate(calc(var(--dx) + (1 - var(--s)) * 15mm), calc(var(--dy) + (1 - var(--s)) * 25mm))
      translateX(calc(30mm * var(--s))) rotate(90deg) scale(var(--s));
  }
  .rot-270 .label {
    transform: translate(calc(var(--dx) + (1 - var(--s)) * 15mm), calc(var(--dy) + (1 - var(--s)) * 25mm))
      translateY(calc(50mm * var(--s))) rotate(-90deg) scale(var(--s));
  }
}
</style>

<style>
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
}
</style>
