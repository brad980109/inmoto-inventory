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
      <div v-if="source" class="src">來源：{{ source }}</div>
      <el-table :data="rows" size="small" border max-height="300">
        <el-table-column label="內部料號" prop="p.internal_sku" min-width="170" />
        <el-table-column label="品名" prop="p.name" min-width="220" show-overflow-tooltip />
        <el-table-column label="品牌" prop="p.brand" width="110" />
        <el-table-column label="定價" width="90" align="right">
          <template #default="{ row }">{{ price(row.p) }}</template>
        </el-table-column>
        <el-table-column label="張數" width="150" align="center">
          <template #default="{ row }"><el-input-number v-model="row.qty" :min="0" :max="999" size="small" /></template>
        </el-table-column>
      </el-table>
      <div class="tip">
        TSC 印表機的「列印喜好設定」紙張請設 50 × 30 mm；列印視窗的「邊界」選「無」、縮放 100%、取消勾選「頁首及頁尾」。
      </div>
    </div>

    <!-- 標籤（螢幕上放大預覽，列印時每張一頁） -->
    <div class="sheet">
      <template v-for="row in rows" :key="row.p.id">
        <div v-for="n in row.qty" :key="n" class="label">
          <div class="l-top">
            <span class="brandmark"><img src="/brand/inmoto-mark.png" alt="" />INMOTO</span>
            <span class="l-date">{{ dateCode }}</span>
          </div>
          <svg class="l-bar" :ref="(el) => drawBarcode(el, row.p.internal_sku)"></svg>
          <div class="l-sku">{{ row.p.internal_sku }}</div>
          <div class="l-mid">
            <span class="l-brand"><img src="/brand/inmoto-mark.png" alt="" />{{ row.p.brand }} {{ row.p.supplier_sku }}</span>
            <span class="l-price">{{ price(row.p) }}</span>
          </div>
          <div class="l-name">{{ row.p.name }}</div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import JsBarcode from 'jsbarcode';
import api from '../api';

const route = useRoute();
const loading = ref(true);
const rows = ref([]); // { p: product, qty }
const source = ref('');
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const date = ref(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);

// 右上角日期：日 + 年 + 月（例：2026-12-03 → 03202612）
const dateCode = computed(() => {
  const [y, m, d] = (date.value || '').split('-');
  return y ? `${d}${y}${m}` : '';
});
const total = computed(() => rows.value.reduce((s, r) => s + (r.qty || 0), 0));
const price = (p) => {
  const v = Number(p.list_price) || Number(p.sale_price) || 0;
  return v ? `$${Math.round(v).toLocaleString('en-US')}` : '';
};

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

async function loadProduct(id) {
  return api.get(`/products/${id}`);
}

onMounted(async () => {
  try {
    const q = route.query;
    if (q.purchase) {
      const o = await api.get(`/purchases/${q.purchase}`);
      source.value = `進貨單 ${o.order_no}（${o.party_name || ''}）`;
      // 同一商品合併張數，數量預設＝進貨數量
      const qtyBy = new Map();
      for (const it of o.items || []) qtyBy.set(it.product_id, (qtyBy.get(it.product_id) || 0) + Math.max(0, Math.round(it.qty || 0)));
      const prods = await Promise.all([...qtyBy.keys()].map(loadProduct));
      rows.value = prods.map((p) => ({ p, qty: qtyBy.get(p.id) }));
    } else if (q.product) {
      const p = await loadProduct(q.product);
      rows.value = [{ p, qty: Number(q.qty) || 1 }];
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
.l-sku { text-align: center; font-size: 2.7mm; font-weight: bold; line-height: 3.3mm; letter-spacing: .15mm; }
.l-mid { display: flex; justify-content: space-between; align-items: center; margin-top: .4mm; line-height: 3.6mm; }
.l-brand { display: flex; align-items: center; gap: .8mm; font-size: 2.5mm; font-weight: bold; white-space: nowrap; overflow: hidden; }
.l-brand img { height: 2.8mm; }
.l-price { font-size: 3.4mm; font-weight: 900; }
.l-name { font-size: 2.5mm; line-height: 3.2mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: bold; }

@media screen {
  /* 螢幕預覽放大 2 倍比較好看清楚 */
  .label { zoom: 2; box-shadow: 0 1px 3px rgba(0,0,0,.15); border-radius: 1mm; }
}

@media print {
  .no-print { display: none !important; }
  .labels-page { padding: 0; background: #fff; min-height: 0; }
  .sheet { display: block; max-width: none; margin: 0; gap: 0; }
  .label { page-break-after: always; break-after: page; }
  .label:last-child { page-break-after: auto; break-after: auto; }
}
</style>

<style>
@media print {
  @page { size: 50mm 30mm; margin: 0 !important; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
}
</style>
