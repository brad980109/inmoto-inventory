<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="filter.q" placeholder="搜尋單號 / 對象 / 料號 / 品名" clearable style="width: 240px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <div style="width: 200px">
          <PartyPicker v-model="filter.party_id" :kind="cfg.partyKind" :placeholder="`全部${cfg.partyLabel}`" @update:model-value="load(1)" />
        </div>
        <el-select v-model="filter.status" placeholder="全部狀態" clearable style="width: 110px" @change="load(1)">
          <el-option v-for="(s, k) in DOC_STATUS" :key="k" :label="s.label" :value="k" />
        </el-select>
        <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 250px" @change="load(1)" />
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <div style="flex: 1" />
        <el-button type="primary" icon="Plus" @click="$router.push(`${cfg.base}/new`)">新增{{ cfg.label }}</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border class="click-rows" @row-click="(r) => $router.push(`${cfg.base}/${r.id}`)">
        <el-table-column label="單號" width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.order_no }}<el-tag v-if="row.legacy" size="small" type="info" style="margin-left: 4px">舊</el-tag></template>
        </el-table-column>
        <el-table-column prop="order_date" label="日期" width="105" />
        <el-table-column :prop="cfg.extraDate" :label="cfg.extraLabel" width="105" />
        <el-table-column v-if="cfg.hasWarehouse" prop="warehouse_name" label="倉庫" width="80" />
        <el-table-column prop="party_name" :label="cfg.partyLabel" min-width="150" show-overflow-tooltip />
        <el-table-column prop="item_count" label="品項" width="60" align="right" />
        <el-table-column prop="total_qty" label="數量" width="70" align="right" />
        <el-table-column v-if="cfg.doneLabel" label="未交" width="70" align="right">
          <template #default="{ row }"><span :class="{ remain: row.status === 'open' && row.remaining_qty > 0 }">{{ row.remaining_qty }}</span></template>
        </el-table-column>
        <el-table-column v-if="!hidePrice" label="金額" width="110" align="right"><template #default="{ row }">{{ money(row.total) }}</template></el-table-column>
        <el-table-column label="狀態" width="85">
          <template #default="{ row }"><el-tag :type="DOC_STATUS[row.status].type" size="small">{{ DOC_STATUS[row.status].label }}</el-tag></template>
        </el-table-column>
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
import { money, DOC_STATUS } from '../utils/format';
import { DOC_KINDS } from '../utils/docs';
import PartyPicker from '../components/PartyPicker.vue';
import { useAuth } from '../stores/auth';

const props = defineProps({ kind: { type: String, required: true } });
const cfg = computed(() => DOC_KINDS[props.kind]);
// 進貨／採購的單價就是進價（成本）：一般帳號不顯示金額
const auth = useAuth();
const hidePrice = computed(() => (props.kind === 'purchase' || props.kind === 'supplyOrder') && !auth.isAdmin);
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const filter = reactive({ q: '', party_id: null, status: '', range: null });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get(cfg.value.base, {
      params: { q: filter.q, party_id: filter.party_id, status: filter.status, from: filter.range?.[0], to: filter.range?.[1], page: page.value, pageSize: pageSize.value },
    });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

onMounted(() => load());
onReturn(() => load());
</script>

<style scoped>
.click-rows :deep(.el-table__row) { cursor: pointer; }
.remain { color: #B26B12; font-weight: 600; }
</style>
