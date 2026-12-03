<template>
  <div class="page">
    <div class="stats">
      <div class="card stat"><div class="muted">{{ c.balanceLabel }}合計</div><div class="value num">{{ money(summary.balance) }}</div></div>
      <div class="card stat"><div class="muted">{{ c.partyLabel }}數</div><div class="value num">{{ num(summary.parties) }}</div></div>
      <div class="card stat"><div class="muted">未結單數</div><div class="value num">{{ num(summary.orders) }}</div></div>
    </div>

    <div class="card" style="margin-top: 16px">
      <div class="toolbar">
        <el-input v-model="q" :placeholder="`搜尋${c.partyLabel}名稱 / 代號 / 電話`" clearable style="width: 260px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <el-radio-group v-model="sort" @change="load(1)">
          <el-radio-button value="balance">金額大到小</el-radio-button>
          <el-radio-button value="oldest">最久未結</el-radio-button>
        </el-radio-group>
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <el-button icon="Download" @click="download(c.api, { q })">匯出 Excel</el-button>
        <div style="flex: 1" />
        <el-button type="success" icon="Money" @click="dlg.open()">新增{{ c.moneyLabel }}</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border class="click-rows" @row-click="openParty">
        <el-table-column prop="party_code" label="代號" width="130" show-overflow-tooltip />
        <el-table-column prop="party_name" :label="c.partyLabel" min-width="180" show-overflow-tooltip />
        <el-table-column prop="phone" label="電話" width="140" show-overflow-tooltip />
        <el-table-column prop="order_count" label="未結單數" width="90" align="right" />
        <el-table-column :label="`${c.balanceLabel}金額`" width="130" align="right">
          <template #default="{ row }"><b class="num">{{ money(row.balance) }}</b></template>
        </el-table-column>
        <el-table-column prop="oldest_date" label="最早單據日" width="110" />
        <el-table-column prop="latest_date" label="最近單據日" width="110" />
        <el-table-column label="操作" width="100" fixed="right">
          <template #default="{ row }"><el-button link type="success" @click.stop="dlg.open(row.party_id, row.party_name)">{{ c.moneyAction }}</el-button></template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <span class="muted" style="margin-right: auto">點一下可以看該{{ c.partyLabel }}的未結單據</span>
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>

    <el-drawer v-model="drawer.show" :title="`${drawer.name}：未結單據`" size="640px">
      <el-table :data="drawer.orders" border v-loading="drawer.loading">
        <el-table-column label="單號" width="190">
          <template #default="{ row }">
            <router-link :to="`${c.orderBase}/${row.id}`">{{ row.order_no }}</router-link>
            <el-tag v-if="row.legacy" size="small" type="info" style="margin-left: 4px">舊</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="order_date" label="日期" width="105" />
        <el-table-column label="金額" width="100" align="right"><template #default="{ row }">{{ money(row.total) }}</template></el-table-column>
        <el-table-column :label="c.balanceLabel" width="100" align="right"><template #default="{ row }"><b>{{ money(row.balance) }}</b></template></el-table-column>
        <el-table-column label="方式" width="90"><template #default="{ row }">{{ methodLabel(row.payment_method) }}</template></el-table-column>
      </el-table>
      <div style="margin-top: 12px; text-align: right">
        <el-button type="success" icon="Money" @click="dlg.open(drawer.id, drawer.name)">{{ c.moneyAction }}</el-button>
      </div>
    </el-drawer>

    <MoneyDialog ref="dlg" :kind="kind" @saved="afterSave" />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { onReturn } from '../utils/keepAlive';
import api, { download } from '../api';
import { money, num, methodLabel } from '../utils/format';
import MoneyDialog from '../components/MoneyDialog.vue';

const props = defineProps({ kind: { type: String, required: true } }); // ar | ap
const c = computed(() => (props.kind === 'ar'
  ? { api: '/receivables', partyLabel: '客戶', balanceLabel: '應收', moneyLabel: '收款單', moneyAction: '收款', orderBase: '/sales' }
  : { api: '/payables', partyLabel: '供應商', balanceLabel: '應付', moneyLabel: '付款單', moneyAction: '付款', orderBase: '/purchases' }));

const rows = ref([]);
const total = ref(0);
const summary = ref({});
const page = ref(1);
const pageSize = ref(20);
const q = ref('');
const sort = ref('balance');
const loading = ref(false);
const dlg = ref();
const drawer = reactive({ show: false, id: null, name: '', orders: [], loading: false });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get(c.value.api, { params: { q: q.value, sort: sort.value, page: page.value, pageSize: pageSize.value } });
    rows.value = res.rows;
    total.value = res.total;
    summary.value = res.summary;
  } finally {
    loading.value = false;
  }
}

async function openParty(row) {
  Object.assign(drawer, { show: true, id: row.party_id, name: row.party_name, orders: [], loading: true });
  try { drawer.orders = await api.get(`${c.value.api}/${row.party_id}/orders`); } finally { drawer.loading = false; }
}

function afterSave() {
  load();
  if (drawer.show) openParty({ party_id: drawer.id, party_name: drawer.name });
}

onMounted(() => load());
onReturn(() => load());
</script>

<style scoped>
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
.stat .value { font-size: 24px; font-weight: 700; margin-top: 6px; }
.click-rows :deep(.el-table__row) { cursor: pointer; }
</style>
