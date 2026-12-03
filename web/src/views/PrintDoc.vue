<template>
  <div class="print-root">
    <!-- 螢幕上才看得到的工具列 -->
    <div class="toolbar no-print">
      <span>{{ cfg?.title }}　{{ doc?.order_no || doc?.receipt_no }}</span>
      <div style="flex: 1" />
      <el-button type="primary" icon="Printer" :disabled="!doc" @click="doPrint">列印</el-button>
      <el-button @click="closeWin">關閉</el-button>
    </div>

    <div v-if="error" class="sheet"><p>{{ error }}</p></div>
    <div v-else-if="!doc" class="sheet"><p>載入中…</p></div>

    <article v-else class="sheet">
      <!-- 抬頭 -->
      <header class="head">
        <div class="company">
          <img src="/brand/inmoto-mark.png" alt="" class="logo" />
          <div>
            <div class="co-name">伊摩多</div>
            <div class="co-sub">INMOTO</div>
          </div>
        </div>
        <div class="title-box">
          <div class="title">{{ cfg.title }}</div>
          <div class="no">{{ doc.order_no || doc.receipt_no }}</div>
          <div v-if="statusLabel" class="status" :class="doc.status">{{ statusLabel }}</div>
        </div>
      </header>

      <!-- 基本資料 -->
      <section class="info">
        <div v-if="party" class="info-col">
          <div class="info-row"><span class="k">{{ cfg.partyLabel }}</span><b>{{ party.name }}</b><span v-if="party.code" class="muted">（{{ party.code }}）</span></div>
          <div v-if="party.contact" class="info-row"><span class="k">聯絡人</span>{{ party.contact }}</div>
          <div v-if="party.phone" class="info-row"><span class="k">電話</span>{{ party.phone }}</div>
          <div v-if="party.address" class="info-row"><span class="k">地址</span>{{ party.address }}</div>
          <div v-if="party.tax_id" class="info-row"><span class="k">統一編號</span>{{ party.tax_id }}</div>
        </div>
        <div v-else-if="kind === 'transfer'" class="info-col">
          <div class="info-row"><span class="k">調出倉</span><b>{{ doc.from_name }}</b></div>
          <div class="info-row"><span class="k">調入倉</span><b>{{ doc.to_name }}</b></div>
        </div>
        <div class="info-col">
          <div class="info-row"><span class="k">日期</span>{{ doc.order_date || doc.receipt_date }}</div>
          <div v-if="cfg.extra && doc[cfg.extra[0]]" class="info-row"><span class="k">{{ cfg.extra[1] }}</span>{{ doc[cfg.extra[0]] }}</div>
          <div v-if="doc.warehouse_name" class="info-row"><span class="k">倉庫</span>{{ doc.warehouse_name }}</div>
          <div v-if="doc.payment_method || doc.method" class="info-row"><span class="k">{{ cfg.methodLabel }}</span>{{ methodLabel(doc.payment_method || doc.method) }}</div>
          <div v-if="doc.src_order" class="info-row"><span class="k">來源單號</span>{{ doc.src_order.order_no }}</div>
          <div class="info-row"><span class="k">製單人</span>{{ doc.created_by || '—' }}</div>
        </div>
      </section>

      <!-- 明細：一般單據 -->
      <table v-if="doc.items" class="items">
        <thead>
          <tr>
            <th class="c-idx">#</th>
            <th class="w-sku">內部料號</th>
            <th class="w-ssku">廠商料號</th>
            <th>品名</th>
            <th class="r w-qty">數量</th>
            <th class="w-unit">單位</th>
            <template v-if="showPrice"><th class="r w-price">單價</th><th class="r w-amt">金額</th></template>
            <th class="w-note">備註</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(it, i) in doc.items" :key="it.id">
            <td class="c-idx">{{ i + 1 }}</td>
            <td class="mono">{{ it.internal_sku }}</td>
            <td class="mono">{{ it.supplier_sku || '' }}</td>
            <td>{{ it.name }}</td>
            <td class="r">{{ num(it.qty) }}</td>
            <td>{{ it.unit || '' }}</td>
            <template v-if="showPrice"><td class="r">{{ money(it.price) }}</td><td class="r">{{ money(it.qty * it.price) }}</td></template>
            <td>{{ it.note || '' }}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td colspan="4" class="r">合計</td>
            <td class="r">{{ num(totalQty) }}</td>
            <td />
            <template v-if="showPrice"><td /><td class="r"><b>{{ money(itemsTotal) }}</b></td></template>
            <td />
          </tr>
        </tfoot>
      </table>

      <!-- 明細：收款／付款單 -->
      <table v-else-if="doc.allocations" class="items">
        <thead><tr><th class="c-idx">#</th><th>沖帳單號</th><th>單據日期</th><th class="r">單據金額</th><th class="r">本次沖帳</th></tr></thead>
        <tbody>
          <tr v-for="(a, i) in doc.allocations" :key="i">
            <td class="c-idx">{{ i + 1 }}</td><td class="mono">{{ a.order_no }}</td><td>{{ a.order_date }}</td>
            <td class="r">{{ money(a.total) }}</td><td class="r">{{ money(a.amount) }}</td>
          </tr>
          <tr v-if="!doc.allocations.length"><td colspan="5" class="empty">預收／預付，未沖帳</td></tr>
        </tbody>
      </table>

      <!-- 金額 -->
      <section v-if="showPrice || doc.allocations" class="sum">
        <div v-if="doc.tax_amount" class="sum-row"><span>稅額</span>{{ money(doc.tax_amount) }}</div>
        <div v-if="doc.total !== undefined && doc.legacy && Math.abs(doc.total - itemsTotal) > 0.005" class="sum-row"><span>單據金額（含稅、運費）</span>{{ money(doc.total) }}</div>
        <div class="sum-row grand"><span>{{ doc.allocations ? `${cfg.title.slice(0, 2)}金額` : '總計' }}</span>{{ money(doc.allocations ? doc.amount : (doc.total ?? itemsTotal)) }}</div>
        <template v-if="doc.paid_amount !== undefined && doc.status === 'confirmed'">
          <div class="sum-row"><span>{{ cfg.paidLabel }}</span>{{ money(doc.paid_amount) }}</div>
          <div class="sum-row"><span>{{ cfg.unpaidLabel }}</span>{{ money(doc.balance) }}</div>
        </template>
      </section>

      <section v-if="doc.note" class="note"><span class="k">備註</span><div>{{ doc.note }}</div></section>

      <!-- 簽名欄 -->
      <section class="sign">
        <div v-for="s in cfg.signs" :key="s" class="sign-box"><span>{{ s }}</span></div>
      </section>

      <footer class="foot">列印時間：{{ printedAt }}　列印人：{{ auth.user?.username }}</footer>
    </article>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import api from '../api';
import { money, num, methodLabel, STATUS, DOC_STATUS } from '../utils/format';
import { useAuth } from '../stores/auth';

const props = defineProps({ kind: { type: String, required: true }, id: { type: String, required: true } });
const auth = useAuth();

// 每種單據的列印設定
const KINDS = {
  sale: { title: '銷貨單', api: '/sales', party: '/customers', partyLabel: '客戶', methodLabel: '收款方式', paidLabel: '已收', unpaidLabel: '未收', signs: ['製單', '倉管', '客戶簽收'] },
  purchase: { title: '進貨單', api: '/purchases', party: '/suppliers', partyLabel: '供應商', methodLabel: '付款方式', paidLabel: '已付', unpaidLabel: '未付', signs: ['製單', '驗收', '倉管'] },
  quote: { title: '報價單', api: '/quotes', party: '/customers', partyLabel: '客戶', extra: ['valid_until', '有效期限'], signs: ['報價人', '客戶確認'] },
  custOrder: { title: '客戶訂單', api: '/cust-orders', party: '/customers', partyLabel: '客戶', extra: ['due_date', '預計出貨日'], signs: ['製單', '客戶確認'] },
  supplyOrder: { title: '採購單', api: '/supply-orders', party: '/suppliers', partyLabel: '供應商', extra: ['due_date', '預計到貨日'], signs: ['採購', '核准', '供應商確認'] },
  transfer: { title: '調撥單', api: '/transfers', signs: ['製單', '調出倉', '調入倉'] },
  receipt: { title: '收款單', api: '/receipts', party: '/customers', partyLabel: '客戶', methodLabel: '收款方式', signs: ['經手', '核准'] },
  payment: { title: '付款單', api: '/payments', party: '/suppliers', partyLabel: '供應商', methodLabel: '付款方式', signs: ['經手', '核准'] },
};
const cfg = computed(() => KINDS[props.kind]);
const doc = ref(null);
const party = ref(null);
const error = ref('');
const printedAt = new Date().toLocaleString('zh-TW', { hour12: false });

// user 帳號看不到進價：API 已拿掉單價時，列印也不顯示金額欄
const showPrice = computed(() => !!doc.value?.items?.some((i) => 'price' in i));
const totalQty = computed(() => (doc.value?.items || []).reduce((s, i) => s + (i.qty || 0), 0));
const itemsTotal = computed(() => Math.round((doc.value?.items || []).reduce((s, i) => s + (i.qty || 0) * (i.price || 0), 0) * 100) / 100);
const statusLabel = computed(() => {
  const s = doc.value?.status;
  if (!s) return '';
  if (s === 'void') return '已作廢';
  if (s === 'draft') return '草稿';
  return (STATUS[s] || DOC_STATUS[s])?.label || '';
});

function doPrint() { window.print(); }
function closeWin() { window.close(); }

onMounted(async () => {
  if (!cfg.value) { error.value = '不支援的單據類型'; return; }
  try {
    doc.value = await api.get(`${cfg.value.api}/${props.id}`);
    const pid = doc.value.party_id;
    if (cfg.value.party && pid) party.value = await api.get(`${cfg.value.party}/${pid}`, { silent: true }).catch(() => ({ name: doc.value.party_name, code: doc.value.party_code }));
    document.title = `${cfg.value.title} ${doc.value.order_no || doc.value.receipt_no}`;
    // 資料出來後自動跳出列印對話框
    if (!new URLSearchParams(location.search).has('noprint')) setTimeout(() => window.print(), 300);
  } catch (e) {
    error.value = e.message || '載入失敗';
  }
});
</script>

<style scoped>
.print-root { background: #E9E9E9; min-height: 100vh; padding: 70px 0 40px; }
.toolbar { position: fixed; top: 0; left: 0; right: 0; z-index: 10; display: flex; align-items: center; gap: 8px; padding: 10px 20px; background: #fff; box-shadow: 0 1px 0 #DDD; font-weight: 600; }
.sheet {
  width: 210mm; min-height: 297mm; margin: 0 auto; background: #fff; box-sizing: border-box; padding: 14mm 14mm 12mm;
  color: #111; font-size: 12.5px; box-shadow: 0 2px 12px rgba(0, 0, 0, .12); display: flex; flex-direction: column;
}
.head { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 10px; border-bottom: 2px solid #111; }
.company { display: flex; align-items: center; gap: 10px; }
.logo { width: 46px; height: 46px; object-fit: contain; }
.co-name { font-size: 20px; font-weight: 800; letter-spacing: 4px; }
.co-sub { font-size: 10px; letter-spacing: 3px; color: #C42B1C; font-weight: 700; }
.title-box { text-align: right; }
.title { font-size: 24px; font-weight: 800; letter-spacing: 6px; }
.no { font-family: Consolas, monospace; font-size: 13px; margin-top: 2px; }
.status { display: inline-block; margin-top: 4px; padding: 1px 8px; border: 1px solid #111; font-size: 11px; font-weight: 700; }
.status.void { color: #C42B1C; border-color: #C42B1C; }
.status.draft { color: #8A5A00; border-color: #8A5A00; }

.info { display: grid; grid-template-columns: 1.3fr 1fr; gap: 16px; margin: 12px 0; }
.info-row { display: flex; gap: 8px; line-height: 1.75; }
.k { flex: none; width: 64px; color: #666; }
.muted { color: #777; }

.items { width: 100%; border-collapse: collapse; margin-top: 4px; table-layout: fixed; }
.items th, .items td { border: 1px solid #999; padding: 4px 6px; vertical-align: top; }
.items th { background: #EFEFEF; font-weight: 700; text-align: left; white-space: nowrap; }
.items .r { text-align: right; white-space: nowrap; }
.items .c-idx { width: 3%; text-align: center; color: #666; }
.items .mono { font-family: Consolas, monospace; font-size: 11px; word-break: break-all; }
.items td { word-break: break-word; }
/* 欄寬用百分比，品名拿剩下的（至少約 25%） */
.w-sku { width: 17%; } .w-ssku { width: 11%; } .w-qty { width: 5%; } .w-unit { width: 4%; } .w-price { width: 8%; } .w-amt { width: 9%; } .w-note { width: 7%; }
.items tfoot td { background: #F7F7F7; font-weight: 600; }
.items .empty { text-align: center; color: #777; }
.items tr { page-break-inside: avoid; }

.sum { margin-left: auto; width: 260px; margin-top: 10px; }
.sum-row { display: flex; justify-content: space-between; padding: 3px 0; }
.sum-row span { color: #555; }
.sum-row.grand { border-top: 1px solid #111; border-bottom: 3px double #111; font-size: 15px; font-weight: 800; padding: 6px 0; }
.sum-row.grand span { color: #111; }

.note { margin-top: 12px; display: flex; gap: 8px; }
.note div { white-space: pre-wrap; flex: 1; }

.sign { margin-top: auto; padding-top: 28px; display: flex; gap: 16px; }
.sign-box { flex: 1; border-top: 1px solid #111; padding-top: 4px; text-align: center; color: #444; height: 40px; }
.foot { margin-top: 10px; font-size: 10.5px; color: #888; text-align: right; }

@media print {
  .no-print { display: none !important; }
  .print-root { background: #fff; padding: 0; min-height: 0; }
  .sheet { box-shadow: none; margin: 0; width: auto; min-height: calc(297mm - 16mm); padding: 0; }
}
</style>

<style>
@page { size: A4; margin: 8mm 10mm; }
</style>
