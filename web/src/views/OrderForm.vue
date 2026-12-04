<template>
  <div class="page" v-loading="loading">
    <div class="page-header">
      <h2 class="title">
        <el-button icon="ArrowLeft" circle size="small" @click="goBack" />
        {{ isNew ? `新增${cfg.label}` : form.order_no }}
        <el-tag v-if="!isNew" :type="STATUS[form.status].type">{{ STATUS[form.status].label }}</el-tag>
        <el-tag v-if="form.legacy" type="info">舊系統匯入</el-tag>
        <el-tag v-if="!hidePrice && form.status === 'confirmed' && Math.abs(form.balance) > 0.005" type="warning">{{ cfg.unpaid }} {{ money(form.balance) }}</el-tag>
      </h2>
      <div>
        <template v-if="editable">
          <el-button v-if="!isNew" type="danger" plain @click="removeDraft">刪除草稿</el-button>
          <el-button :loading="saving" @click="save(false)">儲存草稿</el-button>
          <el-button type="primary" :loading="saving" @click="save(true)">儲存並{{ cfg.confirm }}</el-button>
        </template>
        <el-button v-if="auth.isAdmin && form.status === 'confirmed' && Math.abs(form.balance) > 0.005"
          type="success" plain icon="Money" @click="moneyDlg.open(form.party_id, form.party_name, form.id)">{{ cfg.moneyAction }}</el-button>
        <el-button v-if="!isNew" icon="Printer" @click="printDoc(kind, props.id)">列印</el-button>
        <el-tooltip v-if="!isNew && kind === 'purchase'" :disabled="form.status === 'confirmed'" content="確認入庫後才會產生編號，才能印條碼">
          <span style="margin-left: 12px"><el-button icon="Postcard" :disabled="form.status !== 'confirmed'" @click="printLabels({ purchase: props.id })">印條碼</el-button></span>
        </el-tooltip>
        <el-button v-if="form.status === 'confirmed' && !form.legacy" type="danger" plain @click="voidOrder">作廢</el-button>
      </div>
    </div>

    <div class="card">
      <el-form :model="form" label-position="top" :disabled="!editable" @submit.prevent class="doc-form">
        <el-row :gutter="16">
          <el-col :span="6">
            <el-form-item label="倉庫" required>
              <el-select v-model="form.warehouse_id" placeholder="選擇倉庫" style="width: 100%">
                <el-option v-for="w in whOptions" :key="w.id" :label="w.name" :value="w.id" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item :label="cfg.partyLabel" required>
              <PartyPicker v-model="form.party_id" :kind="kind === 'purchase' ? 'supplier' : 'customer'"
                :initial="form.party_id ? { id: form.party_id, name: form.party_name } : null" />
            </el-form-item>
          </el-col>
          <el-col :span="5">
            <el-form-item label="日期" required>
              <el-date-picker v-model="form.order_date" value-format="YYYY-MM-DD" :clearable="false" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="5">
            <el-form-item :label="cfg.methodLabel">
              <el-select v-model="form.payment_method" style="width: 100%">
                <el-option-group label="當場結清">
                  <el-option v-for="(m, k) in immediateMethods" :key="k" :label="m.label" :value="k" />
                </el-option-group>
                <el-option-group :label="`產生${cfg.balanceLabel}帳款`">
                  <el-option v-for="(m, k) in creditMethods" :key="k" :label="m.label" :value="k" />
                </el-option-group>
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="備註"><el-input v-if="!hidePrice || isNew" v-model="form.note" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" /><span v-else class="muted">（進貨／採購單的備註只有管理員可以看）</span></el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <div v-if="kind === 'sale' && editable" style="margin-bottom: 8px">
        <span class="muted">帶入價格：</span>
        <el-radio-group v-model="priceKey" size="small">
          <el-radio-button value="sale_price">零售價</el-radio-button>
          <el-radio-button value="wholesale_price">批發價</el-radio-button>
          <el-radio-button value="list_price">定價</el-radio-button>
        </el-radio-group>
        <span class="muted" style="margin-left: 8px">（選商品時自動帶入，已加入的明細不會變）</span>
      </div>
      <div class="muted meta">
        <span v-if="form.src_order">來源：<router-link :to="`${cfg.srcBase}/${form.src_order.id}`">{{ cfg.srcLabel }} {{ form.src_order.order_no }}</router-link></span>
        <span v-if="!isNew">建立者：{{ form.created_by || '—' }}　建立時間：{{ form.created_at }}</span>
        <span v-if="form.confirmed_at">確認時間：{{ form.confirmed_at }}</span>
        <span v-if="form.tax_amount && !hidePrice">稅額：{{ money(form.tax_amount) }}</span>
      </div>
    </div>

    <div class="card" style="margin-top: 16px">
      <el-table :data="items" border show-summary :summary-method="summary" :row-class-name="scanRowClass">
        <el-table-column type="index" label="#" width="56" />
        <el-table-column label="圖片" width="64" align="center">
          <template #default="{ row }"><Thumb :src="row.product?.image_path" /></template>
        </el-table-column>
        <el-table-column label="商品" min-width="220">
          <template #default="{ row }">
            <ProductPicker v-if="editable && !row.src_item_id" v-model="row.product_id" :initial="row.product" @pick="(p) => onPick(row, p)" />
            <router-link v-else-if="row.product" :to="`/products/${row.product.id}`">{{ row.product.name }}</router-link>
            <div v-if="row.src_item_id && row.src_qty" class="muted">{{ cfg.srcLabel }}：訂 {{ row.src_qty }}，已交 {{ row.src_done_qty }}</div>
            <div v-if="row.note" class="muted">{{ row.note }}</div>
            <div v-if="row.serials?.length" class="serial-chips">
              <span class="muted">編號</span>
              <el-tag v-for="n in row.serials" :key="n" size="small" :closable="editable" @close="removeSerial(row, n)">{{ fmtSerial(n) }}</el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="內部料號" width="140" show-overflow-tooltip><template #default="{ row }">{{ row.product?.internal_sku }}</template></el-table-column>
        <el-table-column label="廠商料號" width="120" show-overflow-tooltip><template #default="{ row }">{{ row.product?.supplier_sku }}</template></el-table-column>
        <el-table-column v-if="hasItemWarehouse" label="出入倉" width="90"><template #default="{ row }">{{ row.item_warehouse_name || whName }}</template></el-table-column>
        <el-table-column v-if="!form.legacy" :label="`${whName}庫存`" width="100" align="right">
          <template #default="{ row }">
            <span v-if="row.product" :class="{ 'zero-stock': whQty(row.product) === 0 }">{{ whQty(row.product) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="數量" width="130">
          <template #default="{ row }">
            <el-input-number v-if="editable" v-model="row.qty" :step="1" step-strictly size="small" style="width: 120px" />
            <span v-else :class="{ 'neg': row.qty < 0 }">{{ num(row.qty) }} {{ row.product?.unit }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!hidePrice" label="單價" width="130">
          <template #default="{ row }">
            <el-input-number v-if="editable" v-model="row.price" :min="0" :precision="2" :controls="false" size="small" style="width: 110px" />
            <span v-else>{{ money(row.price) }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!hidePrice" label="小計" width="120" align="right">
          <template #default="{ row }"><span :class="{ 'neg': row.qty < 0 }">{{ money((row.qty || 0) * (row.price || 0)) }}</span></template>
        </el-table-column>
        <el-table-column v-if="editable" width="60" align="center">
          <template #default="{ $index }"><el-button link type="danger" icon="Delete" @click="items.splice($index, 1)" /></template>
        </el-table-column>
      </el-table>
      <div v-if="editable" class="muted" style="margin-top: 8px">數量輸入負數代表退貨（{{ kind === 'sale' ? '銷貨退回，庫存加回' : '進貨退出，庫存扣除' }}）。</div>
      <el-button v-if="editable" icon="Plus" style="margin-top: 12px" @click="addRow">新增明細</el-button>
      <el-alert v-if="kind === 'sale' && editable && shortage.length" type="warning" :closable="false" show-icon style="margin-top: 12px"
        :title="`庫存不足：${shortage.join('、')}。可以先存草稿，庫存補足後再出貨。`" />
      <div v-if="hidePrice && editable" class="muted" style="margin-top: 8px">單價（進價）由系統依最近進價自動帶入，一般帳號不顯示金額；需要調整單價請找管理員。</div>
      <div v-if="!hidePrice && form.legacy && form.total !== itemsTotal" class="muted" style="margin-top: 8px">
        單據金額 {{ money(form.total) }}（舊系統含稅、運費等，與明細小計合計可能不同）
      </div>
    </div>

    <div v-if="auth.isAdmin && (form.status === 'confirmed' || form.payments?.length)" class="card" style="margin-top: 16px">
      <div class="page-header" style="margin-bottom: 8px">
        <h3 style="margin: 0">{{ cfg.moneyLabel }}紀錄</h3>
        <div class="muted">單據金額 {{ money(form.total) }}　已{{ cfg.paidWord }} {{ money(form.paid_amount) }}　{{ cfg.unpaid }} <b>{{ money(form.balance) }}</b></div>
      </div>
      <el-table :data="form.payments" border empty-text="尚無紀錄">
        <el-table-column prop="receipt_no" label="單號" width="190" />
        <el-table-column prop="receipt_date" label="日期" width="110" />
        <el-table-column label="方式" width="130"><template #default="{ row }">{{ methodLabel(row.method) }}<el-tag v-if="row.auto" size="small" style="margin-left: 4px">自動</el-tag></template></el-table-column>
        <el-table-column label="本單沖帳金額" width="130" align="right"><template #default="{ row }">{{ money(row.amount) }}</template></el-table-column>
        <el-table-column label="狀態" min-width="90"><template #default="{ row }"><el-tag :type="row.status === 'void' ? 'danger' : 'success'" size="small">{{ row.status === 'void' ? '已作廢' : '有效' }}</el-tag></template></el-table-column>
      </el-table>
    </div>

    <MoneyDialog ref="moneyDlg" :kind="kind === 'sale' ? 'ar' : 'ap'" @saved="load" />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn, dropCache } from '../utils/keepAlive';
import api from '../api';
import { printDoc, printLabels } from '../utils/print';
import { useScan, addScannedItem, scanRowClass, fmtSerial, removeSerial } from '../utils/scanner';
import { money, num, STATUS, today, PAYMENT_METHODS, methodLabel } from '../utils/format';
import Thumb from '../components/Thumb.vue';
import ProductPicker from '../components/ProductPicker.vue';
import PartyPicker from '../components/PartyPicker.vue';
import MoneyDialog from '../components/MoneyDialog.vue';
import { useAuth } from '../stores/auth';
import { useWarehouses } from '../stores/warehouses';

const props = defineProps({ kind: { type: String, required: true }, id: { type: String, required: true } });
const router = useRouter();
const wh = useWarehouses();
const auth = useAuth();
const moneyDlg = ref();
// 進貨單的單價就是進價（成本）：一般帳號不顯示，存檔時由伺服器補上
const hidePrice = computed(() => props.kind === 'purchase' && !auth.isAdmin);

const cfg = computed(() => (props.kind === 'purchase'
  ? {
    label: '進貨單', base: '/purchases', partyLabel: '供應商', confirm: '確認入庫', priceKey: 'cost_price',
    methodLabel: '付款方式', balanceLabel: '應付', unpaid: '未付', paidWord: '付', moneyLabel: '付款', moneyAction: '付款',
    srcLabel: '採購單', srcBase: '/supply-orders',
  }
  : {
    label: '銷貨單', base: '/sales', partyLabel: '客戶', confirm: '確認出貨', priceKey: 'sale_price',
    methodLabel: '收款方式', balanceLabel: '應收', unpaid: '未收', paidWord: '收', moneyLabel: '收款', moneyAction: '收款',
    srcLabel: '客戶訂單', srcBase: '/cust-orders',
  }));

const immediateMethods = Object.fromEntries(Object.entries(PAYMENT_METHODS).filter(([, m]) => m.immediate));
const creditMethods = Object.fromEntries(Object.entries(PAYMENT_METHODS).filter(([, m]) => !m.immediate));

const isNew = computed(() => props.id === 'new');
const loading = ref(false);
const saving = ref(false);
const priceKey = ref('sale_price');
const form = reactive({ party_id: null, warehouse_id: null, payment_method: 'cash', order_date: today(), note: '', status: 'draft', balance: 0, payments: [] });
const whOptions = computed(() => (wh.list.some((w) => w.id === form.warehouse_id) || !form.warehouse_id
  ? wh.list : [...wh.list, { id: form.warehouse_id, name: form.warehouse_name }]));
const whName = computed(() => whOptions.value.find((w) => w.id === form.warehouse_id)?.name || '');
const whQty = (p) => p?.stocks?.[form.warehouse_id] ?? 0;
const items = ref([]);
const editable = computed(() => form.status === 'draft' && !form.legacy);
const hasItemWarehouse = computed(() => items.value.some((i) => i.item_warehouse_name));
const itemsTotal = computed(() => Math.round(items.value.reduce((s, r) => s + (r.qty || 0) * (r.price || 0), 0) * 100) / 100);

const addRow = () => items.value.push({ product_id: null, product: null, qty: 1, price: 0 });

function onPick(row, p) {
  row.product = p;
  row.serials = [];
  if (p) row.price = p[props.kind === 'sale' ? priceKey.value : cfg.value.priceKey] || 0;
}

// 掃條碼：草稿狀態直接加入明細；已確認的單據改成跳到商品頁
useScan((p) => {
  if (!editable.value) return false;
  addScannedItem(items, p, () => ({ product_id: null, product: null, qty: 1, price: 0 }), onPick,
    props.kind === 'sale' && form.warehouse_id ? { warehouseId: form.warehouse_id, whName: whName.value } : null);
  return true;
});

const shortage = computed(() => {
  const need = new Map();
  for (const it of items.value) {
    if (!it.product || it.qty <= 0) continue;
    need.set(it.product.id, { p: it.product, qty: (need.get(it.product.id)?.qty || 0) + (it.qty || 0) });
  }
  return [...need.values()].filter((x) => x.qty > whQty(x.p)).map((x) => `${x.p.internal_sku}（${whName.value}庫存 ${whQty(x.p)}，需要 ${x.qty}）`);
});

function summary({ columns }) {
  return columns.map((c, i) => {
    if (i === 0) return '合計';
    if (c.label === '數量') return num(items.value.reduce((s, r) => s + (r.qty || 0), 0));
    if (c.label === '小計') return money(itemsTotal.value);
    return '';
  });
}

async function load() {
  await wh.load();
  if (isNew.value) {
    form.warehouse_id = wh.list[0]?.id ?? null;
    form.payment_method = props.kind === 'purchase' ? 'credit' : 'cash';
    addRow();
    return;
  }
  loading.value = true;
  try {
    const o = await api.get(`${cfg.value.base}/${props.id}`);
    Object.assign(form, o);
    items.value = o.items.map((it) => ({
      product_id: it.product_id, qty: it.qty, price: it.price, note: it.note, serials: it.serials || [],
      src_item_id: it.src_item_id, src_qty: it.src_qty, src_done_qty: it.src_done_qty, item_warehouse_name: it.item_warehouse_name,
      product: { id: it.product_id, internal_sku: it.internal_sku, supplier_sku: it.supplier_sku, name: it.name, unit: it.unit, image_path: it.image_path, stock: it.stock, stocks: it.stocks },
    }));
  } finally {
    loading.value = false;
  }
}

async function save(confirm) {
  const valid = items.value.filter((it) => it.product_id);
  if (!form.warehouse_id) return ElMessage.warning('請選擇倉庫');
  if (!form.party_id) return ElMessage.warning(`請選擇${cfg.value.partyLabel}`);
  if (!valid.length) return ElMessage.warning('請至少加入一項商品');
  if (valid.some((it) => !it.qty)) return ElMessage.warning('數量不能是 0');
  if (confirm) {
    const immediate = PAYMENT_METHODS[form.payment_method]?.immediate;
    await ElMessageBox.confirm(
      `${cfg.value.confirm}後${whName.value}倉的庫存會立即變動，單據不能再修改（只能作廢）。`
      + (immediate ? `\n${methodLabel(form.payment_method)}：會自動記錄${cfg.value.moneyLabel}。` : `\n${methodLabel(form.payment_method)}：金額會列入${cfg.value.balanceLabel}帳款。`)
      + '\n確定嗎？',
      cfg.value.confirm, { type: 'warning' });
  }
  saving.value = true;
  try {
    const body = {
      party_id: form.party_id, warehouse_id: form.warehouse_id, payment_method: form.payment_method,
      order_date: form.order_date, note: form.note, src_order_id: form.src_order_id || null,
      items: valid.map((it) => ({ product_id: it.product_id, qty: it.qty, price: it.price, src_item_id: it.src_item_id, note: it.note, serials: it.serials || [] })),
    };
    let id = props.id;
    if (isNew.value) id = (await api.post(cfg.value.base, body)).id;
    else await api.put(`${cfg.value.base}/${id}`, body);
    if (confirm) {
      try {
        await api.post(`${cfg.value.base}/${id}/confirm`);
        ElMessage.success(`已${cfg.value.confirm}`);
      } catch {
        ElMessage.warning('已存為草稿，但確認失敗');
      }
    } else {
      ElMessage.success('草稿已儲存');
    }
    if (isNew.value) { dropCache(router.currentRoute.value.fullPath); router.replace(`${cfg.value.base}/${id}`); }
    else load();
  } finally {
    saving.value = false;
  }
}

async function removeDraft() {
  await ElMessageBox.confirm('確定刪除此草稿？', '刪除', { type: 'warning' });
  await api.delete(`${cfg.value.base}/${props.id}`);
  ElMessage.success('已刪除');
  dropCache(router.currentRoute.value.fullPath);
  router.push(cfg.value.base);
}

async function voidOrder() {
  const { value } = await ElMessageBox.prompt(
    '作廢後會自動把庫存改回去；當場結清自動產生的收付款紀錄也會一起作廢。請輸入作廢原因：', `作廢${cfg.value.label}`,
    { type: 'warning', inputValidator: (v) => (!!v?.trim() || '請輸入原因') });
  await api.post(`${cfg.value.base}/${props.id}/void`, { reason: value });
  ElMessage.success('已作廢');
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
.neg { color: #D64545; }
</style>
