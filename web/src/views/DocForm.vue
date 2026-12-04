<template>
  <div class="page" v-loading="loading">
    <div class="page-header">
      <h2 class="title">
        <el-button icon="ArrowLeft" circle size="small" @click="goBack" />
        {{ isNew ? `新增${cfg.label}` : form.order_no }}
        <el-tag v-if="!isNew" :type="DOC_STATUS[form.status].type">{{ DOC_STATUS[form.status].label }}</el-tag>
        <el-tag v-if="form.legacy" type="info">舊系統匯入</el-tag>
      </h2>
      <div>
        <el-button v-if="editable" type="primary" :loading="saving" @click="save">儲存</el-button>
        <!-- 舊系統匯入的單據內容不能改，但進行中的仍可繼續出貨 / 到貨、轉單或結案 -->
        <el-button v-if="!isNew && form.status === 'open' && canConvert" type="success" icon="Right" @click="convert">{{ cfg.convert.label }}</el-button>
        <el-button v-if="!isNew && form.status === 'open'" @click="setStatus('close', '結案')">結案</el-button>
        <el-button v-if="!isNew && form.status === 'closed' && kind !== 'quote'" @click="setStatus('reopen', '重新開啟')">重新開啟</el-button>
        <el-button v-if="!isNew" icon="Printer" @click="printDoc(kind, props.id)">列印</el-button>
        <el-button v-if="editable && !isNew" type="danger" plain @click="setStatus('void', '作廢')">作廢</el-button>
      </div>
    </div>

    <div class="card">
      <el-form :model="form" label-position="top" :disabled="!editable" @submit.prevent class="doc-form">
        <el-row :gutter="16">
          <el-col :span="8">
            <el-form-item :label="cfg.partyLabel" required>
              <PartyPicker v-model="form.party_id" :kind="cfg.partyKind" :initial="form.party_id ? { id: form.party_id, name: form.party_name } : null" />
            </el-form-item>
          </el-col>
          <el-col v-if="cfg.hasWarehouse" :span="5">
            <el-form-item label="倉庫" required>
              <el-select v-model="form.warehouse_id" style="width: 100%">
                <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="5">
            <el-form-item label="日期" required>
              <el-date-picker v-model="form.order_date" value-format="YYYY-MM-DD" :clearable="false" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item :label="cfg.extraLabel">
              <el-date-picker v-model="form[cfg.extraDate]" value-format="YYYY-MM-DD" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="備註"><el-input v-if="!hidePrice || isNew" v-model="form.note" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" /><span v-else class="muted">（進貨／採購單的備註只有管理員可以看）</span></el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <div v-if="cfg.choosePrice && editable" style="margin-bottom: 8px">
        <span class="muted">帶入價格：</span>
        <el-radio-group v-model="priceKey" size="small">
          <el-radio-button value="sale_price">零售價</el-radio-button>
          <el-radio-button value="wholesale_price">批發價</el-radio-button>
          <el-radio-button value="list_price">定價</el-radio-button>
        </el-radio-group>
      </div>
      <div class="muted meta">
        <span v-if="form.upstream">來源：<router-link :to="`${cfg.upstream.base}/${form.upstream.id}`">{{ cfg.upstream.label }} {{ form.upstream.order_no }}</router-link></span>
        <span v-if="!isNew">建立者：{{ form.created_by || '—' }}　建立時間：{{ form.created_at }}</span>
      </div>
      <el-alert v-if="!isNew && form.status === 'open' && !editable && form.legacy" type="info" :closable="false" show-icon style="margin-top: 8px"
        :title="`舊系統匯入的${cfg.label}，內容不能修改；未交的數量可以繼續轉單，或按「結案」。`" />
      <el-alert v-else-if="!isNew && form.status === 'open' && !editable" type="info" :closable="false" show-icon style="margin-top: 8px"
        :title="`已經轉出${cfg.downstream.label}，內容不能再修改。剩下不出的數量可以按「結案」。`" />
    </div>

    <div class="card" style="margin-top: 16px">
      <el-table :data="items" border show-summary :summary-method="summary" :row-class-name="scanRowClass">
        <el-table-column type="index" label="#" width="56" />
        <el-table-column label="圖片" width="64" align="center"><template #default="{ row }"><Thumb :src="row.product?.image_path" /></template></el-table-column>
        <el-table-column label="商品" min-width="220">
          <template #default="{ row }">
            <ProductPicker v-if="editable" v-model="row.product_id" :initial="row.product" @pick="(p) => onPick(row, p)" />
            <router-link v-else-if="row.product" :to="`/products/${row.product.id}`">{{ row.product.name }}</router-link>
            <div v-if="row.note" class="muted">{{ row.note }}</div>
          </template>
        </el-table-column>
        <el-table-column label="內部料號" width="140" show-overflow-tooltip><template #default="{ row }">{{ row.product?.internal_sku }}</template></el-table-column>
        <el-table-column label="廠商料號" width="120" show-overflow-tooltip><template #default="{ row }">{{ row.product?.supplier_sku }}</template></el-table-column>
        <el-table-column v-if="cfg.hasWarehouse && !form.legacy" label="目前庫存" width="90" align="right">
          <template #default="{ row }"><span v-if="row.product">{{ row.product.stocks?.[form.warehouse_id] ?? 0 }}</span></template>
        </el-table-column>
        <el-table-column label="數量" width="130">
          <template #default="{ row }">
            <el-input-number v-if="editable" v-model="row.qty" :min="1" :step="1" step-strictly size="small" style="width: 110px" />
            <span v-else>{{ num(row.qty) }} {{ row.product?.unit }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="cfg.doneLabel && !isNew" :label="cfg.doneLabel" width="80" align="right" prop="done_qty" />
        <el-table-column v-if="cfg.doneLabel && !isNew" label="未交" width="80" align="right">
          <template #default="{ row }"><span :class="{ remain: row.qty - row.done_qty > 0 }">{{ Math.max(row.qty - row.done_qty, 0) }}</span></template>
        </el-table-column>
        <el-table-column v-if="!hidePrice" label="單價" width="130">
          <template #default="{ row }">
            <el-input-number v-if="editable" v-model="row.price" :min="0" :precision="2" :controls="false" size="small" style="width: 110px" />
            <span v-else>{{ money(row.price) }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!hidePrice" label="小計" width="120" align="right"><template #default="{ row }">{{ money((row.qty || 0) * (row.price || 0)) }}</template></el-table-column>
        <el-table-column v-if="editable" width="60" align="center">
          <template #default="{ $index }"><el-button link type="danger" icon="Delete" @click="items.splice($index, 1)" /></template>
        </el-table-column>
      </el-table>
      <el-button v-if="editable" icon="Plus" style="margin-top: 12px" @click="addRow">新增明細</el-button>
    </div>

    <div v-if="hidePrice && editable" class="card muted" style="margin-top: 16px">單價（進價）由系統依最近進價自動帶入，一般帳號不顯示金額；需要調整單價請找管理員。</div>
    <div v-if="form.downstream?.length" class="card" style="margin-top: 16px">
      <h3 style="margin: 0 0 8px">已轉出的{{ cfg.downstream.label }}</h3>
      <el-table :data="form.downstream" border>
        <el-table-column label="單號" width="200">
          <template #default="{ row }"><router-link :to="`${cfg.downstream.base}/${row.id}`">{{ row.order_no }}</router-link></template>
        </el-table-column>
        <el-table-column prop="order_date" label="日期" width="110" />
        <el-table-column label="狀態" width="100">
          <template #default="{ row }"><el-tag size="small" :type="(STATUS[row.status] || DOC_STATUS[row.status]).type">{{ (STATUS[row.status] || DOC_STATUS[row.status]).label }}</el-tag></template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="convDlg.show" :title="cfg.convert.label" width="380px">
      <el-form label-width="80px" @submit.prevent>
        <el-form-item label="出貨倉庫">
          <el-radio-group v-model="convDlg.warehouse_id">
            <el-radio-button v-for="w in wh.list" :key="w.id" :value="w.id">{{ w.name }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <div class="muted">報價單會整張轉成客戶訂單，報價單隨即結案。</div>
      <template #footer>
        <el-button @click="convDlg.show = false">取消</el-button>
        <el-button type="primary" @click="doConvert({ warehouse_id: convDlg.warehouse_id })">建立客戶訂單</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn, dropCache } from '../utils/keepAlive';
import api from '../api';
import { printDoc } from '../utils/print';
import { money, num, today, STATUS, DOC_STATUS } from '../utils/format';
import { DOC_KINDS } from '../utils/docs';
import Thumb from '../components/Thumb.vue';
import ProductPicker from '../components/ProductPicker.vue';
import { useScan, addScannedItem, scanRowClass } from '../utils/scanner';
import PartyPicker from '../components/PartyPicker.vue';
import { useWarehouses } from '../stores/warehouses';
import { useAuth } from '../stores/auth';

const props = defineProps({ kind: { type: String, required: true }, id: { type: String, required: true } });
const router = useRouter();
const wh = useWarehouses();
const cfg = computed(() => DOC_KINDS[props.kind]);
// 進貨／採購的單價就是進價（成本）：一般帳號不顯示金額
const auth = useAuth();
const hidePrice = computed(() => (props.kind === 'purchase' || props.kind === 'supplyOrder') && !auth.isAdmin);

const isNew = computed(() => props.id === 'new');
const loading = ref(false);
const saving = ref(false);
const priceKey = ref(DOC_KINDS[props.kind].priceKey);
const form = reactive({ party_id: null, warehouse_id: null, order_date: today(), note: '', status: 'open', downstream: [] });
const items = ref([]);

const touched = computed(() => items.value.some((i) => i.done_qty > 0) || (form.downstream || []).some((d) => d.status !== 'void'));
const editable = computed(() => isNew.value || (form.status === 'open' && !form.legacy && !touched.value));
const canConvert = computed(() => props.kind === 'quote' || items.value.some((i) => i.qty > i.done_qty));

const addRow = () => items.value.push({ product_id: null, product: null, qty: 1, price: 0, done_qty: 0 });
function onPick(row, p) {
  row.product = p;
  if (p) row.price = p[priceKey.value] || 0;
}

useScan((p) => {
  if (!editable.value) return false;
  addScannedItem(items, p, () => ({ product_id: null, product: null, qty: 1, price: 0, done_qty: 0 }), onPick);
  return true;
});

function summary({ columns }) {
  return columns.map((c, i) => {
    if (i === 0) return '合計';
    if (c.label === '數量') return num(items.value.reduce((s, r) => s + (r.qty || 0), 0));
    if (c.label === '小計') return money(items.value.reduce((s, r) => s + (r.qty || 0) * (r.price || 0), 0));
    return '';
  });
}

async function load() {
  await wh.load();
  if (isNew.value) { form.warehouse_id = wh.list[0]?.id ?? null; addRow(); return; }
  loading.value = true;
  try {
    const o = await api.get(`${cfg.value.base}/${props.id}`);
    Object.assign(form, o);
    items.value = o.items.map((it) => ({
      product_id: it.product_id, qty: it.qty, price: it.price, done_qty: it.done_qty, note: it.note,
      product: { id: it.product_id, internal_sku: it.internal_sku, supplier_sku: it.supplier_sku, name: it.name, unit: it.unit, image_path: it.image_path, stocks: it.stocks },
    }));
  } finally {
    loading.value = false;
  }
}

async function save() {
  const valid = items.value.filter((it) => it.product_id);
  if (!form.party_id) return ElMessage.warning(`請選擇${cfg.value.partyLabel}`);
  if (!valid.length) return ElMessage.warning('請至少加入一項商品');
  saving.value = true;
  try {
    const body = {
      party_id: form.party_id, warehouse_id: form.warehouse_id, order_date: form.order_date,
      [cfg.value.extraDate]: form[cfg.value.extraDate], note: form.note,
      items: valid.map((it) => ({ product_id: it.product_id, qty: it.qty, price: it.price, note: it.note })),
    };
    if (isNew.value) {
      const res = await api.post(cfg.value.base, body);
      ElMessage.success('已建立');
      dropCache(router.currentRoute.value.fullPath);
      router.replace(`${cfg.value.base}/${res.id}`);
    } else {
      await api.put(`${cfg.value.base}/${props.id}`, body);
      ElMessage.success('已儲存');
      load();
    }
  } finally {
    saving.value = false;
  }
}

async function convert() {
  const c = cfg.value.convert;
  if (c.needWarehouse) {
    convDlg.warehouse_id = wh.list[0]?.id ?? null;
    convDlg.show = true;
    return;
  }
  await ElMessageBox.confirm(`會建立一張${c.target === '/sales' ? '銷貨單' : '進貨單'}草稿，帶入所有未交數量。可以在草稿裡調整這次的數量，確認後才會${c.target === '/sales' ? '扣庫存' : '入庫'}。`, c.label, { type: 'info' });
  await doConvert({});
}

const convDlg = reactive({ show: false, warehouse_id: null });
async function doConvert(body) {
  const c = cfg.value.convert;
  const res = await api.post(`${cfg.value.base}/${props.id}/${c.action}`, body);
  convDlg.show = false;
  ElMessage.success(`已建立 ${res.order_no}`);
  router.push(`${c.target}/${res.id}`);
}

async function setStatus(action, label) {
  const { value } = await ElMessageBox.prompt(`確定要${label}這張${cfg.value.label}？可以填寫原因（選填）`, label, { type: 'warning', inputValue: '' });
  await api.post(`${cfg.value.base}/${props.id}/${action}`, { reason: value });
  ElMessage.success(`已${label}`);
  load();
}

function goBack() {
  if (window.history.state?.back) router.back();
  else router.push(cfg.value.base);
}

onMounted(load);
// 切回來時：草稿或新單保留目前輸入；已確認、作廢、結案的單據重抓最新狀態
onReturn(() => { if (!isNew.value && !editable.value) load(); });
</script>

<style scoped>
.title { display: flex; align-items: center; gap: 8px; }
.meta { display: flex; gap: 20px; flex-wrap: wrap; }
.remain { color: #B26B12; font-weight: 600; }
</style>
