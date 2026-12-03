<template>
  <el-dialog v-model="show" :title="`新增${c.label}`" width="820px" top="6vh">
    <el-form label-width="80px" @submit.prevent>
      <el-row :gutter="16">
        <el-col :span="10">
          <el-form-item :label="c.partyLabel" required>
            <PartyPicker v-model="partyId" :kind="kind === 'ar' ? 'customer' : 'supplier'" :initial="partyInitial" @update:model-value="loadOrders()" />
          </el-form-item>
        </el-col>
        <el-col :span="7">
          <el-form-item label="日期" required><el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false" style="width: 100%" /></el-form-item>
        </el-col>
        <el-col :span="7">
          <el-form-item label="方式" label-width="50px">
            <el-select v-model="method" style="width: 100%">
              <el-option v-for="(m, k) in PAYMENT_METHODS" :key="k" :label="m.label" :value="k" />
            </el-select>
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item label="備註"><el-input v-model="note" placeholder="例如：匯款後五碼、支票號碼" /></el-form-item>
    </el-form>

    <div class="toolbar">
      <span class="muted">勾選要沖帳的單據，可修改本次金額（部分{{ c.word }}款）</span>
      <div style="flex: 1" />
      <el-button size="small" :disabled="!orders.length" @click="selectAll">全部沖帳</el-button>
      <el-button size="small" :disabled="!orders.length" @click="clearAll">清除</el-button>
    </div>
    <el-table :data="orders" v-loading="loading" border max-height="380" :empty-text="partyId ? `這個${c.partyLabel}沒有未結帳款` : `請先選擇${c.partyLabel}`">
      <el-table-column width="46" align="center">
        <template #default="{ row }"><el-checkbox v-model="row.checked" @change="(v) => (row.amount = v ? row.balance : 0)" /></template>
      </el-table-column>
      <el-table-column prop="order_no" label="單號" width="190" />
      <el-table-column prop="order_date" label="日期" width="110" />
      <el-table-column label="單據金額" width="110" align="right"><template #default="{ row }">{{ money(row.total) }}</template></el-table-column>
      <el-table-column :label="`未${c.word}`" width="110" align="right"><template #default="{ row }">{{ money(row.balance) }}</template></el-table-column>
      <el-table-column label="本次沖帳" min-width="150">
        <template #default="{ row }">
          <el-input-number v-model="row.amount" :precision="2" :controls="false" size="small" style="width: 130px"
            @change="(v) => (row.checked = !!v)" />
        </template>
      </el-table-column>
    </el-table>
    <template #footer>
      <span class="muted" style="margin-right: 16px">本次{{ c.word }}款合計 <b class="num">{{ money(totalAmount) }}</b></span>
      <el-button @click="show = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="!totalAmount" @click="save">確認{{ c.word }}款</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import { money, today, PAYMENT_METHODS } from '../utils/format';
import PartyPicker from './PartyPicker.vue';

const props = defineProps({ kind: { type: String, required: true } }); // ar | ap
const emit = defineEmits(['saved']);
const c = computed(() => (props.kind === 'ar'
  ? { label: '收款單', partyLabel: '客戶', word: '收', api: '/receipts', bal: '/receivables' }
  : { label: '付款單', partyLabel: '供應商', word: '付', api: '/payments', bal: '/payables' }));

const show = ref(false);
const loading = ref(false);
const saving = ref(false);
const partyId = ref(null);
const partyInitial = ref(null);
const date = ref(today());
const method = ref('remit');
const note = ref('');
const orders = ref([]);
let focusId = null;

const totalAmount = computed(() => Math.round(orders.value.filter((o) => o.checked).reduce((s, o) => s + (o.amount || 0), 0) * 100) / 100);

async function loadOrders() {
  orders.value = [];
  if (!partyId.value) return;
  loading.value = true;
  try {
    const rows = await api.get(`${c.value.bal}/${partyId.value}/orders`);
    orders.value = rows.map((o) => ({ ...o, checked: o.id === focusId, amount: o.id === focusId ? o.balance : 0 }));
  } finally {
    loading.value = false;
  }
}

/** open(客戶/供應商 id, 名稱, 預先勾選的單據 id) */
function open(pid = null, pname = '', orderId = null) {
  partyId.value = pid;
  partyInitial.value = pid ? { id: pid, name: pname } : null;
  focusId = orderId;
  date.value = today();
  method.value = 'remit';
  note.value = '';
  show.value = true;
  loadOrders();
}

const selectAll = () => orders.value.forEach((o) => { o.checked = true; o.amount = o.balance; });
const clearAll = () => orders.value.forEach((o) => { o.checked = false; o.amount = 0; });

async function save() {
  const allocations = orders.value.filter((o) => o.checked && o.amount).map((o) => ({ order_id: o.id, amount: o.amount }));
  saving.value = true;
  try {
    const res = await api.post(c.value.api, { party_id: partyId.value, receipt_date: date.value, method: method.value, note: note.value, allocations });
    ElMessage.success(`已建立${c.value.label} ${res.receipt_no}`);
    show.value = false;
    emit('saved', res.id);
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>
