<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="filter.q" placeholder="搜尋料號 / 品名 / 單號" clearable style="width: 240px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <el-select v-model="filter.warehouse_id" placeholder="全部倉庫" clearable style="width: 120px" @change="load(1)">
          <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" />
        </el-select>
        <el-select v-model="filter.type" placeholder="全部類型" clearable style="width: 130px" @change="load(1)">
          <el-option v-for="(t, k) in MOVEMENT_TYPE" :key="k" :label="t.label" :value="k" />
        </el-select>
        <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 260px" @change="load(1)" />
        <el-tag v-if="filter.product_id" closable @close="filter.product_id = null; load(1)">指定商品 #{{ filter.product_id }}</el-tag>
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <el-button icon="Download" @click="exportXlsx">匯出 Excel</el-button>
        <div style="flex: 1" />
        <el-button type="warning" icon="EditPen" @click="openAdjust">盤點調整</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border>
        <el-table-column prop="created_at" label="時間" width="160" />
        <el-table-column prop="warehouse_name" label="倉庫" width="70" />
        <el-table-column prop="internal_sku" label="內部料號" width="120" />
        <el-table-column prop="supplier_sku" label="廠商料號" width="120" />
        <el-table-column prop="name" label="品名" min-width="160" />
        <el-table-column label="類型" width="100">
          <template #default="{ row }"><el-tag :type="MOVEMENT_TYPE[row.type].type" size="small">{{ MOVEMENT_TYPE[row.type].label }}</el-tag></template>
        </el-table-column>
        <el-table-column label="異動" width="90" align="right">
          <template #default="{ row }"><span :style="{ color: row.qty > 0 ? '#1F9D6B' : '#D64545' }">{{ row.qty > 0 ? '+' : '' }}{{ row.qty }}</span></template>
        </el-table-column>
        <el-table-column label="該倉異動後" width="100" align="right">
          <template #default="{ row }"><span :class="{ 'zero-stock': row.balance === 0 }">{{ row.balance }}</span></template>
        </el-table-column>
        <el-table-column prop="ref_no" label="單號" width="160" />
        <el-table-column prop="note" label="備註" min-width="140" show-overflow-tooltip />
        <el-table-column prop="username" label="操作者" width="100" />
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>

    <el-dialog v-model="adj.show" title="盤點調整" width="520px">
      <el-form label-width="90px" @submit.prevent>
        <el-form-item label="倉庫" required>
          <el-radio-group v-model="adj.warehouse_id" @change="resetActual">
            <el-radio-button v-for="w in wh.list" :key="w.id" :value="w.id">{{ w.name }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="商品" required>
          <ProductPicker v-model="adj.product_id" @pick="(p) => { adj.product = p; resetActual(); }" />
        </el-form-item>
        <template v-if="adj.product">
          <el-form-item label="系統庫存">
            <b>{{ systemQty }}</b>&nbsp;{{ adj.product.unit }}
            <span class="muted" style="margin-left: 12px">（{{ whName }}倉）</span>
          </el-form-item>
          <el-form-item label="實際數量" required>
            <el-input-number v-model="adj.actual_qty" :min="0" :step="1" step-strictly />
            <span style="margin-left: 12px" :style="{ color: diff > 0 ? '#1F9D6B' : diff < 0 ? '#D64545' : '#6B7280' }">
              差異 {{ diff > 0 ? '+' : '' }}{{ diff }}
            </span>
          </el-form-item>
        </template>
        <el-form-item label="原因" required>
          <el-input v-model="adj.reason" placeholder="例如：期初庫存、月底盤點、損壞報廢" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="adj.show = false">取消</el-button>
        <el-button type="primary" :disabled="!adj.product || diff === 0" @click="saveAdjust">確定調整</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { onReturn } from '../utils/keepAlive';
import api, { download } from '../api';
import { MOVEMENT_TYPE } from '../utils/format';
import ProductPicker from '../components/ProductPicker.vue';
import { useWarehouses } from '../stores/warehouses';

const wh = useWarehouses();

const route = useRoute();
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const filter = reactive({ q: '', type: '', warehouse_id: null, range: null, product_id: route.query.product_id ? Number(route.query.product_id) : null });

const params = () => ({
  q: filter.q, type: filter.type, warehouse_id: filter.warehouse_id, product_id: filter.product_id, from: filter.range?.[0], to: filter.range?.[1],
});

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get('/inventory/movements', { params: { ...params(), page: page.value, pageSize: pageSize.value } });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

const exportXlsx = () => download('/inventory/movements', params());

const adj = reactive({ show: false, warehouse_id: null, product_id: null, product: null, actual_qty: 0, reason: '' });
const systemQty = computed(() => adj.product?.stocks?.[adj.warehouse_id] ?? 0);
const whName = computed(() => wh.list.find((w) => w.id === adj.warehouse_id)?.name || '');
const diff = computed(() => (adj.product ? adj.actual_qty - systemQty.value : 0));
const resetActual = () => { adj.actual_qty = systemQty.value; };

function openAdjust() {
  Object.assign(adj, { show: true, warehouse_id: adj.warehouse_id ?? wh.list[0]?.id ?? null, product_id: null, product: null, actual_qty: 0, reason: '' });
}

async function saveAdjust() {
  await api.post('/inventory/adjust', { product_id: adj.product_id, warehouse_id: adj.warehouse_id, actual_qty: adj.actual_qty, reason: adj.reason });
  ElMessage.success('已調整庫存');
  adj.show = false;
  load(1);
}

onMounted(() => { load(); wh.load(); });
onReturn(() => load());
</script>
