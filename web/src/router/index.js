import { createRouter, createWebHistory } from 'vue-router';
import { useAuth } from '../stores/auth';
import MainLayout from '../layouts/MainLayout.vue';

const routes = [
  { path: '/login', component: () => import('../views/Login.vue'), meta: { public: true } },
  // 單據列印（獨立頁面，不含側欄）
  { path: '/print/:kind/:id', component: () => import('../views/PrintDoc.vue'), props: true, meta: { title: '列印' } },
  { path: '/labels', component: () => import('../views/PrintLabels.vue'), meta: { title: '列印條碼' } },
  {
    path: '/',
    component: MainLayout,
    children: [
      { path: '', component: () => import('../views/Dashboard.vue'), meta: { title: '首頁' } },
      { path: 'products', component: () => import('../views/Products.vue'), meta: { title: '商品管理' } },
      { path: 'products/:id', component: () => import('../views/ProductDetail.vue'), props: true, meta: { title: '商品資料' } },
      { path: 'categories', component: () => import('../views/Categories.vue'), meta: { title: '商品分類' } },
      { path: 'suppliers', component: () => import('../views/Parties.vue'), props: { kind: 'supplier' }, meta: { title: '供應商' } },
      { path: 'customers', component: () => import('../views/Parties.vue'), props: { kind: 'customer' }, meta: { title: '客戶' } },
      { path: 'purchases', component: () => import('../views/OrderList.vue'), props: { kind: 'purchase' }, meta: { title: '進貨單' } },
      { path: 'purchases/:id', component: () => import('../views/OrderForm.vue'), props: (r) => ({ kind: 'purchase', id: r.params.id }), meta: { title: '進貨單' } },
      { path: 'sales', component: () => import('../views/OrderList.vue'), props: { kind: 'sale' }, meta: { title: '銷貨單' } },
      { path: 'sales/:id', component: () => import('../views/OrderForm.vue'), props: (r) => ({ kind: 'sale', id: r.params.id }), meta: { title: '銷貨單' } },
      { path: 'quotes', component: () => import('../views/DocList.vue'), props: { kind: 'quote' }, meta: { title: '報價單' } },
      { path: 'quotes/:id', component: () => import('../views/DocForm.vue'), props: (r) => ({ kind: 'quote', id: r.params.id }), meta: { title: '報價單' } },
      { path: 'cust-orders', component: () => import('../views/DocList.vue'), props: { kind: 'custOrder' }, meta: { title: '客戶訂單' } },
      { path: 'cust-orders/:id', component: () => import('../views/DocForm.vue'), props: (r) => ({ kind: 'custOrder', id: r.params.id }), meta: { title: '客戶訂單' } },
      { path: 'supply-orders', component: () => import('../views/DocList.vue'), props: { kind: 'supplyOrder' }, meta: { title: '採購單' } },
      { path: 'supply-orders/:id', component: () => import('../views/DocForm.vue'), props: (r) => ({ kind: 'supplyOrder', id: r.params.id }), meta: { title: '採購單' } },
      { path: 'receivables', component: () => import('../views/Balances.vue'), props: { kind: 'ar' }, meta: { title: '應收帳款', admin: true } },
      { path: 'payables', component: () => import('../views/Balances.vue'), props: { kind: 'ap' }, meta: { title: '應付帳款', admin: true } },
      { path: 'receipts', component: () => import('../views/MoneyList.vue'), props: { kind: 'ar' }, meta: { title: '收款單', admin: true } },
      { path: 'payments', component: () => import('../views/MoneyList.vue'), props: { kind: 'ap' }, meta: { title: '付款單', admin: true } },
      { path: 'transfers', component: () => import('../views/TransferList.vue'), meta: { title: '調撥單' } },
      { path: 'transfers/:id', component: () => import('../views/TransferForm.vue'), props: true, meta: { title: '調撥單' } },
      { path: 'inventory', component: () => import('../views/Inventory.vue'), meta: { title: '庫存異動與盤點' } },
      { path: 'reports', component: () => import('../views/Reports.vue'), meta: { title: '報表', admin: true } },
      { path: 'users', component: () => import('../views/Users.vue'), meta: { title: '帳號管理', admin: true } },
      { path: 'audit', component: () => import('../views/AuditLog.vue'), meta: { title: '操作紀錄', admin: true } },
      { path: 'system', component: () => import('../views/SystemUpdate.vue'), meta: { title: '系統更新', admin: true } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({ history: createWebHistory(), routes });

router.beforeEach(async (to) => {
  const auth = useAuth();
  if (to.meta.public) return true;
  if (!auth.loggedIn) return '/login';
  if (!auth.user) {
    try { await auth.fetchMe(); } catch { auth.logout(); return '/login'; }
  }
  if (to.meta.admin && !auth.isAdmin) return '/';
  document.title = `${to.meta.title || ''} - 伊摩多進銷存`;
  return true;
});

// 系統更新（重新 build）後，還開著的舊頁面會找不到舊版的頁面檔案而點不進去：
// 偵測到就直接整頁重新載入到目標網址，拿到新版程式。用 sessionStorage 防止無限重整。
router.onError((err, to) => {
  const msg = String(err?.message || err);
  if (!/dynamically imported module|Importing a module script failed|module script|Unable to preload|error loading dynamically/i.test(msg)) return;
  const key = 'inv_reload_at';
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 10000) return;
  sessionStorage.setItem(key, String(Date.now()));
  window.location.assign(to?.fullPath || window.location.href);
});

export default router;
