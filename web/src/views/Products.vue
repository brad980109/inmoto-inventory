<template>
  <div class="page">
    <!-- ===== 剛進來：只有搜尋 ===== -->
    <div v-if="!state.searched" class="finder">
      <div class="finder-head">
        <div class="finder-icon"><el-icon :size="26"><Search /></el-icon></div>
        <h1>找商品</h1>
        <p>輸入內部料號、廠商料號、品名或品牌，按 Enter 搜尋</p>
      </div>

      <form class="search-big" @submit.prevent="search">
        <el-icon class="search-big-icon" :size="20"><Search /></el-icon>
        <input ref="bigInput" v-model="state.filter.q" class="search-big-input" placeholder="例如：AGV、1305-AO、WRBR18、ACERBIS" autocomplete="off" />
        <button v-if="state.filter.q" type="button" class="search-big-clear" title="清除" @click="state.filter.q = ''"><el-icon><CircleCloseFilled /></el-icon></button>
        <el-button type="primary" size="large" native-type="submit" class="search-big-btn">搜尋</el-button>
      </form>


      <div class="adv">
        <div class="adv-line">
          <button type="button" class="adv-toggle" @click="showAdv = !showAdv">
            <el-icon><Filter /></el-icon>進階篩選<el-icon class="adv-caret" :class="{ open: showAdv }"><ArrowDown /></el-icon>
          </button>
          <el-checkbox v-model="state.filter.in_stock" true-value="1" false-value="" @change="onHideChange">不顯示沒貨的商品</el-checkbox>
        </div>
        <div v-show="showAdv" class="adv-body">
          <label>分類
            <el-select v-model="state.filter.category_id" placeholder="全部分類" clearable filterable>
              <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
            </el-select>
          </label>
          <label>品牌
            <el-select v-model="state.filter.brand" placeholder="全部品牌" clearable filterable>
              <el-option v-for="b in brands" :key="b.name" :label="`${b.name}（${b.c}）`" :value="b.name" />
            </el-select>
          </label>
          <label>狀態
            <el-select v-model="state.filter.active" placeholder="全部">
              <el-option label="啟用中" value="1" />
              <el-option label="已停用" value="0" />
              <el-option label="全部" value="" />
            </el-select>
          </label>
          <el-button type="primary" plain @click="search">套用篩選</el-button>
        </div>
      </div>

      <div class="finder-foot">
        <span class="muted">共 {{ num(activeCount) }} 項啟用中的商品</span>
        <el-button link type="primary" icon="Plus" @click="editor.open()">新增商品</el-button>
      </div>
    </div>

    <!-- ===== 搜尋結果 ===== -->
    <div v-else class="card">
      <div class="result-bar">
        <form class="search-mini" @submit.prevent="search">
          <el-icon class="search-mini-icon"><Search /></el-icon>
          <input v-model="state.filter.q" class="search-mini-input" placeholder="搜尋內部料號 / 廠商料號 / 品名 / 品牌" autocomplete="off" />
        </form>
        <el-select v-model="state.filter.category_id" placeholder="分類" clearable filterable style="width: 130px" @change="load(1)">
          <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
        </el-select>
        <el-select v-model="state.filter.brand" placeholder="品牌" clearable filterable style="width: 130px" @change="load(1)">
          <el-option v-for="b in brands" :key="b.name" :label="`${b.name}（${b.c}）`" :value="b.name" />
        </el-select>
        <el-select v-model="state.filter.active" placeholder="全部" style="width: 100px" @change="load(1)">
          <el-option label="啟用中" value="1" />
          <el-option label="已停用" value="0" />
          <el-option label="全部" value="" />
        </el-select>
        <el-checkbox v-model="state.filter.in_stock" true-value="1" false-value="" class="hide-oos" @change="onHideChange">不顯示沒貨的商品</el-checkbox>
      </div>

      <div class="result-meta">
        <span>找到 <b class="num">{{ num(total) }}</b> 項商品<template v-if="state.filter.q">，關鍵字「{{ state.filter.q }}」</template></span>
        <!-- 從「快速查看」或其他頁帶入的缺貨條件，可以在這裡取消 -->
        <el-tag v-if="state.filter.zero" closable @close="state.filter.zero = ''; load(1)">{{ ZERO_LABEL[state.filter.zero] }}</el-tag>
        <el-button link type="primary" icon="RefreshLeft" @click="reset">重新搜尋</el-button>
        <div style="flex: 1" />
        <StockLegend />
        <el-button type="primary" icon="Plus" @click="editor.open()">新增商品</el-button>
      </div>

      <div v-if="selected.length" class="batch-bar">
        已勾選 <b>{{ selected.length }}</b> 項
        <el-button size="small" type="success" plain @click="batchActive(true)">全部啟用</el-button>
        <el-button size="small" type="warning" plain @click="batchActive(false)">全部停用</el-button>
        <el-button size="small" link @click="table.clearSelection()">取消勾選</el-button>
      </div>

      <el-table ref="table" :data="rows" v-loading="loading" class="fixed-rows" border row-key="id"
        :row-class-name="({ row }) => levelRowClass(level(row))" @row-click="openDetail" @selection-change="(v) => (selected = v)">
        <el-table-column type="selection" width="44" align="center" />
        <el-table-column label="圖片" width="64" align="center">
          <template #default="{ row }"><Thumb :src="row.image_path" :size="40" /></template>
        </el-table-column>
        <el-table-column prop="internal_sku" label="內部料號" width="170" show-overflow-tooltip />
        <el-table-column prop="supplier_sku" label="廠商料號" width="130" show-overflow-tooltip />
        <el-table-column label="品名" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            <el-tag v-if="!row.active" size="small" type="info" style="margin-right: 4px">停用</el-tag>{{ row.name }}
          </template>
        </el-table-column>
        <el-table-column prop="brand" label="品牌" width="110" show-overflow-tooltip />
        <el-table-column prop="category_name" label="分類" width="120" show-overflow-tooltip />
        <el-table-column prop="supplier_name" label="主要供應商" width="120" show-overflow-tooltip />
        <el-table-column label="零售價" width="90" align="right"><template #default="{ row }">{{ money(row.sale_price) }}</template></el-table-column>
        <el-table-column v-for="w in wh.list" :key="w.id" :label="w.name" width="72" align="right" show-overflow-tooltip>
          <template #default="{ row }"><span :class="cellClass(row.stocks[w.id], level(row), w)" class="num">{{ num(row.stocks[w.id]) }}</span></template>
        </el-table-column>
        <el-table-column label="合計" width="68" align="right">
          <template #default="{ row }"><span :class="{ 'zero-stock': row.stock === 0 }" class="num">{{ num(row.stock) }}</span></template>
        </el-table-column>
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click.stop="editor.open(row)">編輯</el-button>
            <el-button v-if="row.active" link type="info" @click.stop="toggleActive(row)">停用</el-button>
            <el-button v-else link type="success" @click.stop="toggleActive(row)">啟用</el-button>
            <el-button link type="danger" @click.stop="remove(row)">刪除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <span class="muted" style="margin-right: auto">點一下商品可查看詳細資料</span>
        <el-pagination v-model:current-page="state.page" v-model:page-size="state.pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>

    <ProductEditDialog ref="editor" @saved="() => load()" />
  </div>
</template>

<script setup>
import { nextTick, onMounted, reactive, ref } from 'vue';
import { onReturn } from '../utils/keepAlive';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { money, num } from '../utils/format';
import Thumb from '../components/Thumb.vue';
import StockLegend from '../components/StockLegend.vue';
import ProductEditDialog from '../components/ProductEditDialog.vue';
import { useWarehouses, stockLevel, levelRowClass, cellClass } from '../stores/warehouses';

const route = useRoute();
const router = useRouter();
const wh = useWarehouses();
const level = (row) => stockLevel(row.stocks, wh.list);
const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const categories = ref([]);
const brands = ref([]);
const editor = ref();
const table = ref();
const selected = ref([]);

const bigInput = ref();
const showAdv = ref(false);
const activeCount = ref(0);
const EMPTY = () => ({ q: '', brand: '', active: '1', category_id: null, supplier_id: null, zero: '' });

const ZERO_LABEL = { any: '有倉庫沒貨', all: '兩倉都沒貨', partial: '其中一倉沒貨' };

// 這頁會被快取（keep-alive）：切到別頁再回來，搜尋條件、頁碼、結果都保留
// 「不顯示沒貨的商品」：記在這台電腦的瀏覽器，下次打開還是同樣的勾選；按「重新搜尋」也不會清掉
const HIDE_KEY = 'inv_hide_out_of_stock';
let hideSaved = '';
try { hideSaved = localStorage.getItem(HIDE_KEY) === '1' ? '1' : ''; } catch { /* 無法存取時預設不勾 */ }
function onHideChange() {
  try { localStorage.setItem(HIDE_KEY, state.filter.in_stock); } catch { /* 忽略 */ }
  if (state.searched) load(1);
}

const state = reactive({
  filter: { ...EMPTY(), in_stock: hideSaved },
  page: 1,
  pageSize: 20,
  searched: false, // false = 只顯示搜尋畫面
});

// 從其他頁帶 ?zero= 進來時，直接顯示結果
if (route.query.zero) {
  Object.assign(state.filter, EMPTY(), { zero: route.query.zero });
  state.page = 1;
  state.searched = true;
}

function search() {
  state.searched = true;
  load(1);
}

function reset() {
  Object.assign(state.filter, EMPTY());
  state.searched = false;
  rows.value = [];
  selected.value = [];
  nextTick(() => bigInput.value?.focus());
}

async function load(p) {
  if (p) state.page = p;
  loading.value = true;
  try {
    const res = await api.get('/products', { params: { ...state.filter, page: state.page, pageSize: state.pageSize } });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function loadOptions() {
  [categories.value, brands.value] = await Promise.all([api.get('/categories'), api.get('/products/brands')]);
}

function openDetail(row, column) {
  if (column?.type === 'selection') return; // 點勾選框不要跳頁
  router.push(`/products/${row.id}`);
}

async function toggleActive(row) {
  const on = !row.active;
  if (!on) {
    await ElMessageBox.confirm(`停用「${row.internal_sku} ${row.name}」？停用後不會出現在進貨、銷貨、調撥的商品搜尋裡，庫存與歷史紀錄都會保留。`, '停用商品', { type: 'warning' });
  }
  await api.put(`/products/${row.id}/active`, { active: on });
  ElMessage.success(on ? '已啟用' : '已停用');
  load();
}

async function batchActive(on) {
  const list = selected.value;
  const withStock = on ? 0 : list.filter((p) => p.stock > 0).length;
  await ElMessageBox.confirm(
    `確定${on ? '啟用' : '停用'}勾選的 ${list.length} 項商品？` + (withStock ? `\n其中 ${withStock} 項還有庫存。` : ''),
    on ? '批次啟用' : '批次停用', { type: on ? 'info' : 'warning' });
  const res = await api.post('/products/batch-active', { ids: list.map((p) => p.id), active: on });
  ElMessage.success(`已${on ? '啟用' : '停用'} ${res.count} 項`);
  table.value.clearSelection();
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(`確定刪除「${row.internal_sku} ${row.name}」？已有異動紀錄的商品會改為停用。`, '刪除商品', { type: 'warning' });
  const res = await api.delete(`/products/${row.id}`);
  ElMessage.success(res.deactivated ? '商品已有紀錄，已改為停用' : '已刪除');
  load();
}

onMounted(async () => {
  await wh.load();
  if (state.searched) load();
  else nextTick(() => bigInput.value?.focus());
  loadOptions();
  api.get('/products', { params: { active: 1, pageSize: 1 } }).then((r) => { activeCount.value = r.total; });
});
// 切回來時悄悄更新庫存數字（條件不變）
onReturn(() => { if (state.searched) load(); });
</script>

<style scoped>
/* 每一列固定高度：文字不換行，超出以 … 表示（滑鼠移上去看全部） */
.fixed-rows :deep(.el-table__row) { cursor: pointer; height: 56px; }
.fixed-rows :deep(.el-table__cell) { padding: 6px 0; }
.fixed-rows :deep(.cell) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 22px; }
.fixed-rows :deep(.el-table__row:not(.row-zero):not(.row-partial):hover > td) { background: #F5F5F5 !important; }
.batch-bar { display: flex; align-items: center; gap: 10px; padding: 8px 12px; margin-bottom: 10px; background: var(--black); color: #fff; border-radius: 10px; }

/* ===== 搜尋畫面 ===== */
.finder { max-width: 780px; margin: 7vh auto 0; display: flex; flex-direction: column; align-items: stretch; }
.finder-head { margin-bottom: 22px; }
.finder-icon { display: none; }
.finder-head { text-align: center; }
.finder-head h1 { margin: 0 0 6px; font-size: 28px; font-weight: 700; color: var(--ink); }
.finder-head p { margin: 0; color: var(--ink-3); font-size: 14px; }

.search-big {
  display: flex; align-items: center; gap: 12px; height: 60px; padding: 0 0 0 20px;
  background: var(--surface); border: 1px solid #D4D4D4; border-radius: 14px; overflow: hidden; box-shadow: 0 2px 8px rgba(0, 0, 0, .06);
}
.search-big:focus-within { border-color: var(--ink-3); box-shadow: 0 0 0 4px rgba(0, 0, 0, .06); }
.search-big-icon { color: var(--ink-3); }
.search-big-input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; font: inherit; font-size: 17px; color: var(--ink); }
.search-big-input::placeholder { color: #ABABA4; }
.search-big-clear { border: 0; background: none; color: #ABABA4; cursor: pointer; display: flex; padding: 4px; }
.search-big-clear:hover { color: var(--ink); }
.search-big-btn { height: 46px; padding: 0 28px; border-radius: 10px; font-size: 15px; margin: 0 7px 0 0; }


.adv { margin-top: 26px; padding-top: 4px; }
.adv-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.hide-oos { margin-left: 6px; }
.adv-toggle {
  display: flex; align-items: center; gap: 6px; margin: 0; border: 0; background: none; cursor: pointer;
  color: var(--ink-3); font: inherit; font-size: 13px; font-weight: 600; padding: 6px 0;
}
.adv-toggle:hover { color: var(--ink); }
.adv-caret { transition: transform .15s ease; }
.adv-caret.open { transform: rotate(180deg); }
.adv-body {
  margin-top: 10px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) auto; gap: 14px 16px; align-items: end;
  background: var(--surface); border-radius: var(--radius); box-shadow: var(--shadow-sm); padding: 18px;
}
.adv-body label { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; font-weight: 600; color: var(--ink-3); }
.finder-foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 22px; }

/* ===== 結果畫面 ===== */
.result-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
.search-mini {
  display: flex; align-items: center; gap: 8px; width: 280px; height: 34px; padding: 0 12px; box-sizing: border-box;
  background: var(--surface); border: 1px solid var(--el-border-color); border-radius: 8px; transition: border-color .1s ease;
}
.search-mini:focus-within { border-color: var(--ink); }
.search-mini-icon { color: var(--ink-4); }
.search-mini-input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; font-size: 14px; color: var(--ink); }
.result-meta { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; font-size: 13.5px; color: var(--ink-2); }
.result-meta b { color: var(--ink); }
</style>
