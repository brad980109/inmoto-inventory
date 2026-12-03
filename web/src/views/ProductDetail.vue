<template>
  <div class="page" v-loading="loading">
    <div class="page-header">
      <h2 class="title">
        <el-button icon="ArrowLeft" circle size="small" @click="goBack" />
        <FieldHistory :changes="changes" field="name" label="品名">{{ p.name || '商品' }}</FieldHistory>
        <FieldHistory v-if="p.id && !p.active" :changes="changes" field="active" label="狀態"><el-tag type="info">已停用</el-tag></FieldHistory>
        <el-tag v-else-if="lvl === 'all'" type="danger">全部缺貨</el-tag>
        <el-tag v-else-if="lvl === 'partial'" type="warning">部分缺貨</el-tag>
      </h2>
      <div>
        <el-button v-if="p.id" icon="Postcard" @click="printLabels({ product: p.id, qty: 1 })">印條碼</el-button>
        <el-button icon="EditPen" @click="$router.push({ path: '/inventory', query: { product_id: p.id } })">盤點 / 異動</el-button>
        <el-button v-if="p.id && p.active" type="warning" plain @click="toggleActive">停用商品</el-button>
        <el-button v-else-if="p.id" type="success" plain @click="toggleActive">啟用商品</el-button>
        <el-button type="primary" icon="Edit" @click="editor.open(p)">編輯商品</el-button>
      </div>
    </div>

    <template v-if="p.id">
      <div class="top">
        <div class="card img-card">
          <el-image v-if="p.image_path" :src="p.image_path" :preview-src-list="[p.image_path]" preview-teleported fit="contain" class="big-img" />
          <div v-else class="big-img empty"><el-icon size="48"><Picture /></el-icon><div>沒有圖片</div></div>
        </div>

        <div class="card info-card">
          <el-descriptions :column="2" border size="default">
            <el-descriptions-item label="內部料號"><FieldHistory :changes="changes" field="internal_sku" label="內部料號"><b>{{ p.internal_sku }}</b></FieldHistory></el-descriptions-item>
            <el-descriptions-item label="廠商料號"><FieldHistory :changes="changes" field="supplier_sku" label="廠商料號">{{ p.supplier_sku || '—' }}</FieldHistory></el-descriptions-item>
            <el-descriptions-item label="品牌"><FieldHistory :changes="changes" field="brand" label="品牌">{{ p.brand || '—' }}</FieldHistory></el-descriptions-item>
            <el-descriptions-item label="分類"><FieldHistory :changes="changes" field="category_id" label="分類">{{ p.category_name || '—' }}</FieldHistory></el-descriptions-item>
            <el-descriptions-item label="主要供應商"><FieldHistory :changes="changes" field="supplier_id" label="主要供應商">{{ p.supplier_name || '—' }}</FieldHistory></el-descriptions-item>
            <el-descriptions-item label="單位"><FieldHistory :changes="changes" field="unit" label="單位">{{ p.unit || '—' }}</FieldHistory></el-descriptions-item>
            <el-descriptions-item label="最近進貨日">{{ p.last_in_date || '—' }}</el-descriptions-item>
            <el-descriptions-item label="最近出貨日">{{ p.last_out_date || '—' }}</el-descriptions-item>
            <el-descriptions-item label="建檔日">{{ p.created_at?.slice(0, 10) }}</el-descriptions-item>
            <el-descriptions-item label="最後修改">{{ p.updated_at?.slice(0, 16) }}</el-descriptions-item>
            <el-descriptions-item label="備註" :span="2"><FieldHistory :changes="changes" field="note" label="備註"><span class="note">{{ p.note || '—' }}</span></FieldHistory></el-descriptions-item>
          </el-descriptions>

          <div class="section-title">各倉庫存</div>
          <div class="boxes">
            <div v-for="w in wh.list" :key="w.id" class="box" :class="boxClass(w)">
              <div class="muted">{{ w.name }}<span v-if="!w.alert">（不列入缺貨）</span></div>
              <div class="box-val num">{{ num(p.stocks[w.id]) }}</div>
            </div>
            <div class="box total">
              <div class="muted">合計</div>
              <div class="box-val num">{{ num(p.stock) }} <small>{{ p.unit }}</small></div>
            </div>
          </div>
        </div>
      </div>

      <div class="card prices" :class="{ 'no-cost': !auth.isAdmin }">
        <div v-if="auth.isAdmin">
          <div class="section-title">成本</div>
          <div class="boxes">
            <div v-for="f in COST_FIELDS" :key="f.key" class="box">
              <div class="muted">{{ f.label }}</div>
              <div class="box-val num"><FieldHistory :changes="changes" :field="f.key" :label="f.label">{{ money(p[f.key]) }}</FieldHistory></div>
            </div>
          </div>
        </div>
        <div>
          <div class="section-title">售價</div>
          <div class="boxes">
            <div v-for="f in SALE_FIELDS" :key="f.key" class="box">
              <div class="muted">{{ f.label }}</div>
              <div class="box-val num"><FieldHistory :changes="changes" :field="f.key" :label="f.label">{{ p[f.key] ? money(p[f.key]) : '—' }}</FieldHistory></div>
            </div>
          </div>
        </div>
      </div>

      <div class="card" style="margin-top: 16px">
        <el-tabs v-model="tab" @tab-change="loadTab(1)">
          <el-tab-pane label="庫存異動" name="movements" />
          <el-tab-pane label="進貨紀錄" name="purchase" />
          <el-tab-pane label="銷貨紀錄" name="sale" />
          <el-tab-pane label="調撥紀錄" name="transfer" />
        </el-tabs>

        <el-table v-if="tab === 'movements'" :data="hist.rows" v-loading="hist.loading" border>
          <el-table-column prop="created_at" label="時間" width="160" />
          <el-table-column prop="warehouse_name" label="倉庫" width="110" />
          <el-table-column label="類型" width="100">
            <template #default="{ row }"><el-tag :type="MOVEMENT_TYPE[row.type]?.type" size="small">{{ MOVEMENT_TYPE[row.type]?.label }}</el-tag></template>
          </el-table-column>
          <el-table-column label="異動" width="80" align="right">
            <template #default="{ row }"><span :style="{ color: row.qty > 0 ? '#1F9D6B' : '#D64545' }">{{ row.qty > 0 ? '+' : '' }}{{ row.qty }}</span></template>
          </el-table-column>
          <el-table-column prop="balance" label="該倉異動後" width="100" align="right" />
          <el-table-column prop="ref_no" label="單號" width="170" />
          <el-table-column prop="note" label="備註" min-width="160" show-overflow-tooltip />
          <el-table-column prop="username" label="操作者" width="100" />
        </el-table>

        <el-table v-else-if="tab === 'transfer'" :data="hist.rows" v-loading="hist.loading" border>
          <el-table-column label="單號" width="170">
            <template #default="{ row }"><router-link :to="`/transfers/${row.order_id}`">{{ row.order_no }}</router-link></template>
          </el-table-column>
          <el-table-column prop="order_date" label="日期" width="110" />
          <el-table-column label="調撥方向" min-width="180">
            <template #default="{ row }">{{ row.from_name }} → {{ row.to_name }}</template>
          </el-table-column>
          <el-table-column prop="qty" label="數量" width="90" align="right" />
          <el-table-column label="狀態" width="90">
            <template #default="{ row }"><el-tag :type="STATUS[row.status]?.type" size="small">{{ STATUS[row.status]?.label }}</el-tag></template>
          </el-table-column>
        </el-table>

        <el-table v-else :data="hist.rows" v-loading="hist.loading" border>
          <el-table-column label="單號" width="170">
            <template #default="{ row }"><router-link :to="`/${tab === 'sale' ? 'sales' : 'purchases'}/${row.order_id}`">{{ row.order_no }}</router-link></template>
          </el-table-column>
          <el-table-column prop="order_date" label="日期" width="110" />
          <el-table-column prop="warehouse_name" label="倉庫" width="110" />
          <el-table-column prop="party_name" :label="tab === 'sale' ? '客戶' : '供應商'" min-width="160" show-overflow-tooltip />
          <el-table-column prop="qty" label="數量" width="80" align="right" />
          <template v-if="tab === 'sale' || auth.isAdmin">
            <el-table-column label="單價" width="100" align="right"><template #default="{ row }">{{ money(row.price) }}</template></el-table-column>
            <el-table-column label="金額" width="110" align="right"><template #default="{ row }">{{ money(row.amount) }}</template></el-table-column>
          </template>
          <el-table-column label="狀態" width="90">
            <template #default="{ row }"><el-tag :type="STATUS[row.status]?.type" size="small">{{ STATUS[row.status]?.label }}</el-tag></template>
          </el-table-column>
        </el-table>

        <div class="pager">
          <span v-if="tab === 'movements'" class="muted" style="margin-right: auto">舊系統搬過來的庫存會以「盤點調整（舊系統期初匯入）」顯示</span>
          <el-pagination v-model:current-page="hist.page" :page-size="20" :total="hist.total" layout="total, prev, pager, next" @current-change="loadTab()" />
        </div>
      </div>
    </template>

    <ProductEditDialog ref="editor" @saved="load" />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { money, num, STATUS, MOVEMENT_TYPE, COST_FIELDS, SALE_FIELDS } from '../utils/format';
import ProductEditDialog from '../components/ProductEditDialog.vue';
import FieldHistory from '../components/FieldHistory.vue';
import { useWarehouses, stockLevel } from '../stores/warehouses';
import { useAuth } from '../stores/auth';
import { onReturn } from '../utils/keepAlive';
import { printLabels } from '../utils/print';

const auth = useAuth();
const props = defineProps({ id: { type: String, required: true } });
const router = useRouter();
const wh = useWarehouses();
const editor = ref();
const loading = ref(false);
const p = ref({ stocks: {} });
const changes = ref([]); // 欄位編輯紀錄（滑鼠移到欄位上顯示）
const lvl = computed(() => (p.value.active ? stockLevel(p.value.stocks, wh.list) : null));

function boxClass(w) {
  if (!w.alert || (p.value.stocks[w.id] ?? 0) !== 0 || !lvl.value) return '';
  return lvl.value === 'all' ? 'box-red' : 'box-yellow';
}

async function load() {
  loading.value = true;
  try {
    await wh.load();
    [p.value, changes.value] = await Promise.all([api.get(`/products/${props.id}`), api.get(`/products/${props.id}/changes`)]);
    document.title = `${p.value.name} - 伊摩多進銷存`;
  } finally {
    loading.value = false;
  }
}

const tab = ref('movements');
const hist = reactive({ rows: [], total: 0, page: 1, loading: false });

async function loadTab(page) {
  if (page) {
    hist.page = page;
    hist.rows = []; // 切換分頁時先清空，避免用上一個分頁的資料畫新欄位
  }
  hist.loading = true;
  try {
    const params = { page: hist.page, pageSize: 20 };
    const res = tab.value === 'movements'
      ? await api.get('/inventory/movements', { params: { ...params, product_id: props.id } })
      : await api.get(`/products/${props.id}/history`, { params: { ...params, kind: tab.value } });
    hist.rows = res.rows;
    hist.total = res.total;
  } finally {
    hist.loading = false;
  }
}

async function toggleActive() {
  const on = !p.value.active;
  if (!on) {
    await ElMessageBox.confirm('停用後不會出現在進貨、銷貨、調撥的商品搜尋裡，庫存與歷史紀錄都會保留。確定停用？', '停用商品', { type: 'warning' });
  }
  await api.put(`/products/${p.value.id}/active`, { active: on });
  ElMessage.success(on ? '已啟用' : '已停用');
  load();
}

function goBack() {
  if (window.history.state?.back) router.back();
  else router.push('/products');
}

onMounted(() => { load(); loadTab(1); });
onReturn(() => { load(); loadTab(); }); // 從別頁切回來時更新庫存與紀錄
</script>

<style scoped>
.title { display: flex; align-items: center; gap: 10px; }
.top { display: grid; grid-template-columns: 340px 1fr; gap: 16px; }
@media (max-width: 1000px) { .top { grid-template-columns: 1fr; } }
.img-card { display: flex; align-items: center; justify-content: center; }
.big-img { width: 100%; height: 320px; border-radius: 10px; background: var(--surface-2); }
.big-img.empty { display: flex; flex-direction: column; align-items: center; justify-content: center; color: #C3C8D0; gap: 8px; }
.note { white-space: pre-wrap; word-break: break-word; }
.section-title { font-weight: 600; margin: 16px 0 8px; }
.boxes { display: flex; gap: 10px; flex-wrap: wrap; }
.box { border-radius: 10px; padding: 10px 14px; min-width: 110px; background: var(--surface-2); }
.box-val { font-size: 20px; font-weight: 700; margin-top: 2px; color: var(--ink); }
.box.total { background: #fff; box-shadow: 0 0 0 1px var(--line); }

.box-red { background: var(--red-bg); box-shadow: inset 0 0 0 1px #F6CFC9; }
.box-red .box-val { color: var(--red); }
.box-yellow { background: var(--amber-bg); box-shadow: inset 0 0 0 1px #F2DDAE; }
.box-yellow .box-val { color: var(--amber); }
.prices { margin-top: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.prices .section-title { margin-top: 0; }
@media (max-width: 1000px) { .prices { grid-template-columns: 1fr; } }
.prices.no-cost { grid-template-columns: 1fr; }
</style>
