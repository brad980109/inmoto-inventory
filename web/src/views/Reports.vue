<template>
  <div class="page">
    <div class="card">
      <el-tabs v-model="tab" @tab-change="load">
        <el-tab-pane label="銷售報表" name="sales" />
        <el-tab-pane label="進貨報表" name="purchases" />
        <el-tab-pane label="庫存報表" name="stock" />
      </el-tabs>
      <div class="toolbar">
        <template v-if="tab !== 'stock'">
          <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" :clearable="false" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 260px" @change="load" />
          <el-select v-model="warehouseId" placeholder="全部倉庫" clearable style="width: 120px" @change="load">
            <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" />
          </el-select>
          <el-radio-group v-model="group" @change="load">
            <el-radio-button value="product">依商品</el-radio-button>
            <el-radio-button value="party">依{{ tab === 'sales' ? '客戶' : '供應商' }}</el-radio-button>
          </el-radio-group>
        </template>
        <template v-else>
          <el-input v-model="q" placeholder="搜尋料號、品名、品牌" prefix-icon="Search" clearable style="width: 240px"
            @keyup.enter="load" @clear="load" />
          <el-select v-model="brand" placeholder="全部品牌" clearable filterable style="width: 150px" @change="load">
            <el-option v-for="b in brands" :key="b.name" :label="b.name" :value="b.name" />
          </el-select>
          <el-select v-model="categoryId" placeholder="全部分類" clearable style="width: 160px" @change="load">
            <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
          <el-select v-model="zero" placeholder="庫存狀態：全部" clearable style="width: 180px" @change="load">
            <el-option label="有倉庫沒貨（紅＋黃）" value="any" />
            <el-option label="全部倉庫都沒貨（紅）" value="all" />
          </el-select>
          <el-button type="primary" icon="Search" @click="load">搜尋</el-button>
          <StockLegend />
        </template>
        <div style="flex: 1" />
        <el-button type="success" icon="Download" @click="exportXlsx">匯出 Excel</el-button>
      </div>

      <div v-if="data.summary" class="summary">
        <div v-for="(v, k) in data.summary" :key="k"><span class="muted">{{ k }}</span> <b class="num">{{ /金額|價值/.test(k) ? money(v) : typeof v === 'number' ? num(v) : v }}</b></div>
      </div>

      <el-table :data="pagedRows" v-loading="loading" border max-height="600"
        :row-class-name="({ row }) => (tab === 'stock' ? levelRowClass(row.level) : '')">
        <el-table-column v-for="c in data.columns" :key="c.key" :prop="c.key" :label="c.label"
          :align="isNumeric(c.key) ? 'right' : 'left'" :min-width="c.key === 'name' || c.key === 'party_name' ? 180 : 110">
          <template #default="{ row }">
            <span :class="stockCls(c.key, row)">{{ fmt(c.key, row[c.key]) }}</span>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="data.rows.length" :page-sizes="[50, 100, 200]"
          layout="total, sizes, prev, pager, next" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { onReturn } from '../utils/keepAlive';
import api, { download } from '../api';
import { money, num, today, monthStart } from '../utils/format';
import StockLegend from '../components/StockLegend.vue';
import { useWarehouses, levelRowClass, cellClass } from '../stores/warehouses';

const wh = useWarehouses();
const warehouseId = ref(null);
const zero = ref('');

const tab = ref('sales');
const range = ref([monthStart(), today()]);
const group = ref('product');
const categoryId = ref(null);
const categories = ref([]);
const brands = ref([]);
const q = ref('');
const brand = ref('');
const data = ref({ columns: [], rows: [] });
const loading = ref(false);
const page = ref(1);
const pageSize = ref(50);
// 列印時印出全部列（不只目前這一頁）
const printing = ref(false);
const onBefore = () => { printing.value = true; };
const onAfter = () => { printing.value = false; };
onMounted(() => { window.addEventListener('beforeprint', onBefore); window.addEventListener('afterprint', onAfter); });
onUnmounted(() => { window.removeEventListener('beforeprint', onBefore); window.removeEventListener('afterprint', onAfter); });
const pagedRows = computed(() => (printing.value ? data.value.rows : data.value.rows.slice((page.value - 1) * pageSize.value, page.value * pageSize.value)));

const MONEY_KEYS = ['amount', 'avg_price', 'cost_price', 'stock_value'];
const NUM_KEYS = ['qty', 'stock', 'order_count'];
const isNumKey = (k) => NUM_KEYS.includes(k) || k.startsWith('wh_');
const isNumeric = (k) => MONEY_KEYS.includes(k) || isNumKey(k);
const fmt = (k, v) => (MONEY_KEYS.includes(k) ? money(v) : isNumKey(k) ? num(v) : v);
function stockCls(k, row) {
  if (tab.value !== 'stock') return '';
  if (k.startsWith('wh_')) return cellClass(row[k], row.level, wh.list.find((w) => `wh_${w.id}` === k));
  if (k === 'stock' && row.stock === 0) return 'zero-stock';
  return '';
}

function params() {
  if (tab.value === 'stock') {
    return { q: q.value.trim() || undefined, brand: brand.value || undefined, category_id: categoryId.value, zero: zero.value || undefined };
  }
  return { from: range.value[0], to: range.value[1], group: group.value, warehouse_id: warehouseId.value };
}

async function load() {
  loading.value = true;
  try {
    data.value = await api.get(`/reports/${tab.value}`, { params: params() });
    page.value = 1;
  } finally {
    loading.value = false;
  }
}

const exportXlsx = () => download(`/reports/${tab.value}`, params());
onReturn(() => load());

onMounted(async () => {
  load();
  wh.load();
  [categories.value, brands.value] = await Promise.all([api.get('/categories'), api.get('/products/brands')]);
});
</script>

<style scoped>
.summary { display: flex; gap: 28px; flex-wrap: wrap; background: var(--surface-2); padding: 10px 14px; border-radius: 10px; margin-bottom: 12px; }
.summary b { font-size: 16px; margin-left: 4px; }
</style>
