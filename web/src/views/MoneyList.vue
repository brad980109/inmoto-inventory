<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="filter.q" placeholder="搜尋單號 / 對象 / 沖帳單號 / 備註" clearable style="width: 260px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <div style="width: 200px">
          <PartyPicker v-model="filter.party_id" :kind="kind === 'ar' ? 'customer' : 'supplier'" :placeholder="`全部${c.partyLabel}`" @update:model-value="load(1)" />
        </div>
        <el-select v-model="filter.method" placeholder="全部方式" clearable style="width: 130px" @change="load(1)">
          <el-option v-for="(m, k) in PAYMENT_METHODS" :key="k" :label="m.label" :value="k" />
        </el-select>
        <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 250px" @change="load(1)" />
        <el-checkbox v-model="filter.manual" @change="load(1)">不含當場結清自動產生的</el-checkbox>
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <div style="flex: 1" />
        <el-button type="success" icon="Money" @click="dlg.open()">新增{{ c.label }}</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border class="click-rows" @row-click="openDetail">
        <el-table-column label="單號" width="190" show-overflow-tooltip>
          <template #default="{ row }">{{ row.receipt_no }}<el-tag v-if="row.legacy" size="small" type="info" style="margin-left: 4px">舊</el-tag></template>
        </el-table-column>
        <el-table-column prop="receipt_date" label="日期" width="105" />
        <el-table-column prop="party_name" :label="c.partyLabel" min-width="160" show-overflow-tooltip />
        <el-table-column label="方式" width="130"><template #default="{ row }">{{ methodLabel(row.method) }}<el-tag v-if="row.auto" size="small" style="margin-left: 4px">自動</el-tag></template></el-table-column>
        <el-table-column label="金額" width="120" align="right"><template #default="{ row }">{{ money(row.amount) }}</template></el-table-column>
        <el-table-column prop="order_count" label="沖帳單數" width="90" align="right" />
        <el-table-column label="狀態" width="85"><template #default="{ row }"><el-tag :type="row.status === 'void' ? 'danger' : 'success'" size="small">{{ row.status === 'void' ? '已作廢' : '有效' }}</el-tag></template></el-table-column>
        <el-table-column prop="note" label="備註" min-width="160" show-overflow-tooltip />
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>

    <el-dialog v-model="detail.show" :title="`${c.label} ${detail.m.receipt_no || ''}`" width="680px">
      <el-descriptions :column="2" border>
        <el-descriptions-item :label="c.partyLabel">{{ detail.m.party_name }}</el-descriptions-item>
        <el-descriptions-item label="日期">{{ detail.m.receipt_date }}</el-descriptions-item>
        <el-descriptions-item label="方式">{{ methodLabel(detail.m.method) }}</el-descriptions-item>
        <el-descriptions-item label="金額"><b>{{ money(detail.m.amount) }}</b></el-descriptions-item>
        <el-descriptions-item label="狀態">{{ detail.m.status === 'void' ? '已作廢' : '有效' }}{{ detail.m.auto ? '（當場結清自動產生）' : '' }}{{ detail.m.legacy ? '（舊系統匯入）' : '' }}</el-descriptions-item>
        <el-descriptions-item label="建立者">{{ detail.m.created_by || '—' }}</el-descriptions-item>
        <el-descriptions-item label="備註" :span="2"><span style="white-space: pre-wrap">{{ detail.m.note || '—' }}</span></el-descriptions-item>
      </el-descriptions>
      <h4>沖帳明細</h4>
      <el-table :data="detail.m.allocations || []" border>
        <el-table-column label="單號" width="200">
          <template #default="{ row }"><router-link :to="`${c.orderBase}/${row.order_id}`" @click="detail.show = false">{{ row.order_no }}</router-link></template>
        </el-table-column>
        <el-table-column prop="order_date" label="日期" width="110" />
        <el-table-column label="單據金額" width="120" align="right"><template #default="{ row }">{{ money(row.total) }}</template></el-table-column>
        <el-table-column label="本次沖帳" width="120" align="right"><template #default="{ row }">{{ money(row.amount) }}</template></el-table-column>
      </el-table>
      <template #footer>
        <el-button v-if="detail.m.status === 'confirmed' && !detail.m.auto && !detail.m.legacy" type="danger" plain @click="voidIt">作廢</el-button>
        <el-button icon="Printer" @click="printDoc(kind === 'ar' ? 'receipt' : 'payment', detail.m.id)">列印</el-button>
        <el-button @click="detail.show = false">關閉</el-button>
      </template>
    </el-dialog>

    <MoneyDialog ref="dlg" :kind="kind" @saved="() => load(1)" />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn } from '../utils/keepAlive';
import api from '../api';
import { printDoc } from '../utils/print';
import { money, methodLabel, PAYMENT_METHODS } from '../utils/format';
import PartyPicker from '../components/PartyPicker.vue';
import MoneyDialog from '../components/MoneyDialog.vue';

const props = defineProps({ kind: { type: String, required: true } }); // ar | ap
const c = computed(() => (props.kind === 'ar'
  ? { api: '/receipts', label: '收款單', partyLabel: '客戶', orderBase: '/sales' }
  : { api: '/payments', label: '付款單', partyLabel: '供應商', orderBase: '/purchases' }));

const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const dlg = ref();
const filter = reactive({ q: '', party_id: null, method: '', range: null, manual: false });
const detail = reactive({ show: false, m: {} });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get(c.value.api, {
      params: {
        q: filter.q, party_id: filter.party_id, method: filter.method, auto: filter.manual ? 0 : undefined,
        from: filter.range?.[0], to: filter.range?.[1], page: page.value, pageSize: pageSize.value,
      },
    });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function openDetail(row) {
  detail.m = await api.get(`${c.value.api}/${row.id}`);
  detail.show = true;
}

async function voidIt() {
  const { value } = await ElMessageBox.prompt('作廢後，沖帳的單據會恢復成未結。請輸入作廢原因：', `作廢${c.value.label}`,
    { type: 'warning', inputValidator: (v) => (!!v?.trim() || '請輸入原因') });
  await api.post(`${c.value.api}/${detail.m.id}/void`, { reason: value });
  ElMessage.success('已作廢');
  detail.show = false;
  load();
}

onMounted(() => load());
onReturn(() => load());
</script>

<style scoped>
.click-rows :deep(.el-table__row) { cursor: pointer; }
</style>
