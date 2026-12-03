<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="filter.q" placeholder="搜尋單號 / 對象 / 料號 / 品名" clearable style="width: 240px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <div style="width: 200px">
          <PartyPicker v-model="filter.party_id" :kind="kind === 'purchase' ? 'supplier' : 'customer'" :placeholder="`全部${cfg.partyLabel}`" @update:model-value="load(1)" />
        </div>
        <el-select v-model="filter.warehouse_id" placeholder="全部倉庫" clearable style="width: 120px" @change="load(1)">
          <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" />
        </el-select>
        <el-select v-model="filter.status" placeholder="全部狀態" clearable style="width: 110px" @change="load(1)">
          <el-option v-for="(s, k) in STATUS" :key="k" :label="s.label" :value="k" />
        </el-select>
        <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 250px" @change="load(1)" />
        <el-checkbox v-model="filter.unpaid" @change="load(1)">只看{{ cfg.unpaid }}</el-checkbox>
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <div style="flex: 1" />
        <el-button type="primary" icon="Plus" @click="$router.push(`${cfg.base}/new`)">新增{{ cfg.label }}</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border class="click-rows" @row-click="(r) => $router.push(`${cfg.base}/${r.id}`)">
        <el-table-column prop="order_no" label="單號" width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.order_no }}<el-tag v-if="row.legacy" size="small" type="info" style="margin-left: 4px">舊</el-tag></template>
        </el-table-column>
        <el-table-column prop="order_date" label="日期" width="105" />
        <el-table-column prop="warehouse_name" label="倉庫" width="80" />
        <el-table-column prop="party_name" :label="cfg.partyLabel" min-width="150" show-overflow-tooltip />
        <el-table-column prop="item_count" label="品項" width="60" align="right" />
        <el-table-column v-if="!hidePrice" label="金額" width="110" align="right"><template #default="{ row }">{{ money(row.total) }}</template></el-table-column>
        <el-table-column :label="cfg.methodLabel" width="110"><template #default="{ row }">{{ methodLabel(row.payment_method) }}</template></el-table-column>
        <el-table-column v-if="!hidePrice" :label="cfg.unpaid" width="110" align="right">
          <template #default="{ row }"><span v-if="Math.abs(row.balance) > 0.005" class="unpaid">{{ money(row.balance) }}</span><span v-else class="muted">—</span></template>
        </el-table-column>
        <el-table-column label="狀態" width="85">
          <template #default="{ row }"><el-tag :type="STATUS[row.status].type" size="small">{{ STATUS[row.status].label }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="created_by" label="建立者" width="90" show-overflow-tooltip />
        <el-table-column v-if="!hidePrice" prop="note" label="備註" min-width="140" show-overflow-tooltip />
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { onReturn } from '../utils/keepAlive';
import api from '../api';
import { money, STATUS, methodLabel } from '../utils/format';
import { useWarehouses } from '../stores/warehouses';
import PartyPicker from '../components/PartyPicker.vue';
import { useAuth } from '../stores/auth';

const props = defineProps({ kind: { type: String, required: true } });
const wh = useWarehouses();
// 進貨／採購的單價就是進價（成本）：一般帳號不顯示金額
const auth = useAuth();
const hidePrice = computed(() => (props.kind === 'purchase' || props.kind === 'supplyOrder') && !auth.isAdmin);
const cfg = computed(() => (props.kind === 'purchase'
  ? { label: '進貨單', base: '/purchases', partyLabel: '供應商', methodLabel: '付款方式', unpaid: '未付' }
  : { label: '銷貨單', base: '/sales', partyLabel: '客戶', methodLabel: '收款方式', unpaid: '未收' }));

const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const filter = reactive({ q: '', party_id: null, warehouse_id: null, status: '', range: null, unpaid: false });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get(cfg.value.base, {
      params: {
        q: filter.q, party_id: filter.party_id, warehouse_id: filter.warehouse_id, status: filter.status,
        from: filter.range?.[0], to: filter.range?.[1], unpaid: filter.unpaid ? 1 : undefined,
        page: page.value, pageSize: pageSize.value,
      },
    });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

onMounted(() => { load(); wh.load(); });
onReturn(() => load());
</script>

<style scoped>
.click-rows :deep(.el-table__row) { cursor: pointer; }
.unpaid { color: #B26B12; font-weight: 600; }
</style>
