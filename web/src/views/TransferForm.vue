<template>
  <div class="page" v-loading="loading">
    <div class="page-header">
      <h2>
        <el-button icon="ArrowLeft" circle size="small" @click="$router.push('/transfers')" />
        {{ isNew ? '新增調撥單' : form.order_no }}
        <el-tag v-if="!isNew" :type="STATUS[form.status].type" style="margin-left: 8px">{{ STATUS[form.status].label }}</el-tag>
      </h2>
      <div>
        <template v-if="editable">
          <el-button v-if="!isNew" type="danger" plain @click="removeDraft">刪除草稿</el-button>
          <el-button :loading="saving" @click="save(false)">儲存草稿</el-button>
          <el-button type="primary" :loading="saving" @click="save(true)">儲存並確認調撥</el-button>
        </template>
        <el-button v-if="!isNew" icon="Printer" @click="printDoc('transfer', props.id)">列印</el-button>
        <el-button v-if="form.status === 'confirmed'" type="danger" plain @click="voidOrder">作廢</el-button>
      </div>
    </div>

    <div class="card">
      <el-form :model="form" label-position="top" :disabled="!editable" @submit.prevent class="doc-form">
        <el-row :gutter="16" align="middle">
          <el-col :span="5">
            <el-form-item label="來源倉" required>
              <el-select v-model="form.from_warehouse_id" style="width: 100%" @change="onFromChange">
                <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="1" style="text-align: center; padding-top: 30px">
            <el-button v-if="editable" icon="Switch" circle size="small" title="對調" @click="swap" />
            <el-icon v-else><Right /></el-icon>
          </el-col>
          <el-col :span="5">
            <el-form-item label="目的倉" required>
              <el-select v-model="form.to_warehouse_id" style="width: 100%">
                <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" :disabled="w.id === form.from_warehouse_id" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="5">
            <el-form-item label="日期" required>
              <el-date-picker v-model="form.order_date" value-format="YYYY-MM-DD" :clearable="false" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="備註"><el-input v-model="form.note" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" /></el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <div v-if="!isNew" class="muted">建立者：{{ form.created_by }}　建立時間：{{ form.created_at }}<span v-if="form.confirmed_at">　確認時間：{{ form.confirmed_at }}</span></div>
    </div>

    <div class="card" style="margin-top: 16px">
      <el-table :data="items" border :row-class-name="scanRowClass">
        <el-table-column type="index" label="#" width="56" />
        <el-table-column label="圖片" width="70" align="center">
          <template #default="{ row }"><Thumb :src="row.product?.image_path" /></template>
        </el-table-column>
        <el-table-column label="商品" min-width="220">
          <template #default="{ row }">
            <ProductPicker v-if="editable" v-model="row.product_id" :initial="row.product" @pick="(p) => { row.product = p; row.serials = []; }" />
            <span v-else>{{ row.product?.name }}</span>
            <div v-if="row.serials?.length" class="serial-chips">
              <span class="muted">編號</span>
              <el-tag v-for="n in row.serials" :key="n" size="small" :closable="editable" @close="removeSerial(row, n)">{{ fmtSerial(n) }}</el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="內部料號" width="120"><template #default="{ row }">{{ row.product?.internal_sku }}</template></el-table-column>
        <el-table-column label="廠商料號" width="120"><template #default="{ row }">{{ row.product?.supplier_sku }}</template></el-table-column>
        <el-table-column v-for="w in wh.list" :key="w.id" :label="`${w.name}庫存`" width="96" align="right">
          <template #default="{ row }">
            <span v-if="row.product" :class="{ 'zero-stock': (row.product.stocks?.[w.id] ?? 0) === 0 }">{{ row.product.stocks?.[w.id] ?? 0 }}</span>
          </template>
        </el-table-column>
        <el-table-column label="調撥數量" width="140">
          <template #default="{ row }">
            <el-input-number v-if="editable" v-model="row.qty" :min="1" :step="1" step-strictly size="small" style="width: 120px" />
            <span v-else>{{ num(row.qty) }} {{ row.product?.unit }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="editable" width="60" align="center">
          <template #default="{ $index }"><el-button link type="danger" icon="Delete" @click="items.splice($index, 1)" /></template>
        </el-table-column>
      </el-table>
      <el-button v-if="editable" icon="Plus" style="margin-top: 12px" @click="addRow">新增明細</el-button>
      <el-alert v-if="editable && shortage.length" type="warning" :closable="false" show-icon style="margin-top: 12px"
        :title="`${fromName}庫存不足：${shortage.join('、')}`" />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn, dropCache } from '../utils/keepAlive';
import api from '../api';
import { printDoc } from '../utils/print';
import { num, STATUS, today } from '../utils/format';
import Thumb from '../components/Thumb.vue';
import ProductPicker from '../components/ProductPicker.vue';
import { useScan, addScannedItem, scanRowClass, fmtSerial, removeSerial } from '../utils/scanner';
import { useWarehouses } from '../stores/warehouses';

const props = defineProps({ id: { type: String, required: true } });
const router = useRouter();
const wh = useWarehouses();

const isNew = computed(() => props.id === 'new');
const loading = ref(false);
const saving = ref(false);
const form = reactive({ from_warehouse_id: null, to_warehouse_id: null, order_date: today(), note: '', status: 'draft' });
const items = ref([]);
const editable = computed(() => form.status === 'draft');
const nameOf = (id) => wh.list.find((w) => w.id === id)?.name || '';
const fromName = computed(() => nameOf(form.from_warehouse_id));

const addRow = () => items.value.push({ product_id: null, product: null, qty: 1 });
useScan((p) => {
  if (!editable.value) return false;
  addScannedItem(items, p, () => ({ product_id: null, product: null, qty: 1 }), (row, prod) => { row.product = prod; },
    form.from_warehouse_id ? { warehouseId: form.from_warehouse_id, whName: fromName.value } : null);
  return true;
});

function swap() {
  [form.from_warehouse_id, form.to_warehouse_id] = [form.to_warehouse_id, form.from_warehouse_id];
}

function onFromChange(id) {
  if (form.to_warehouse_id === id) form.to_warehouse_id = wh.list.find((w) => w.id !== id)?.id ?? null;
}

const shortage = computed(() => {
  const need = new Map();
  for (const it of items.value) {
    if (!it.product) continue;
    need.set(it.product.id, { p: it.product, qty: (need.get(it.product.id)?.qty || 0) + (it.qty || 0) });
  }
  return [...need.values()]
    .filter((x) => x.qty > (x.p.stocks?.[form.from_warehouse_id] ?? 0))
    .map((x) => `${x.p.internal_sku}（庫存 ${x.p.stocks?.[form.from_warehouse_id] ?? 0}，需要 ${x.qty}）`);
});

async function load() {
  await wh.load();
  if (isNew.value) {
    form.from_warehouse_id = wh.list[0]?.id ?? null;
    form.to_warehouse_id = wh.list[1]?.id ?? null;
    addRow();
    return;
  }
  loading.value = true;
  try {
    const o = await api.get(`/transfers/${props.id}`);
    Object.assign(form, o);
    items.value = o.items.map((it) => ({
      product_id: it.product_id, qty: it.qty, serials: it.serials || [],
      product: { id: it.product_id, internal_sku: it.internal_sku, supplier_sku: it.supplier_sku, name: it.name, unit: it.unit, image_path: it.image_path, stock: it.stock, stocks: it.stocks },
    }));
  } finally {
    loading.value = false;
  }
}

async function save(confirm) {
  const valid = items.value.filter((it) => it.product_id);
  if (!form.from_warehouse_id || !form.to_warehouse_id) return ElMessage.warning('請選擇來源倉和目的倉');
  if (form.from_warehouse_id === form.to_warehouse_id) return ElMessage.warning('來源倉和目的倉不能相同');
  if (!valid.length) return ElMessage.warning('請至少加入一項商品');
  if (confirm) {
    await ElMessageBox.confirm(
      `確認後會從「${fromName.value}」扣庫存、加到「${nameOf(form.to_warehouse_id)}」，單據不能再修改（只能作廢）。確定嗎？`,
      '確認調撥', { type: 'warning' });
  }
  saving.value = true;
  try {
    const body = { ...form, items: valid };
    let id = props.id;
    if (isNew.value) id = (await api.post('/transfers', body)).id;
    else await api.put(`/transfers/${id}`, body);
    if (confirm) {
      try {
        await api.post(`/transfers/${id}/confirm`);
        ElMessage.success('已確認調撥');
      } catch {
        ElMessage.warning('已存為草稿，但確認失敗');
      }
    } else {
      ElMessage.success('草稿已儲存');
    }
    if (isNew.value) { dropCache(router.currentRoute.value.fullPath); router.replace(`/transfers/${id}`); }
    else load();
  } finally {
    saving.value = false;
  }
}

async function removeDraft() {
  await ElMessageBox.confirm('確定刪除此草稿？', '刪除', { type: 'warning' });
  await api.delete(`/transfers/${props.id}`);
  ElMessage.success('已刪除');
  dropCache(router.currentRoute.value.fullPath);
  router.push('/transfers');
}

async function voidOrder() {
  const { value } = await ElMessageBox.prompt('作廢後會把貨移回來源倉。請輸入作廢原因：', '作廢調撥單',
    { type: 'warning', inputValidator: (v) => (!!v?.trim() || '請輸入原因') });
  await api.post(`/transfers/${props.id}/void`, { reason: value });
  ElMessage.success('已作廢');
  load();
}

onMounted(load);
// 切回來時：草稿或新單保留目前輸入；已確認、作廢、結案的單據重抓最新狀態
onReturn(() => { if (!isNew.value && !editable.value) load(); });
</script>
