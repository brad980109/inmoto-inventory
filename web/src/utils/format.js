const nf = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });

export const money = (n) => `$${nf.format(Number(n) || 0)}`;
export const num = (n) => nf.format(Number(n) || 0);

export const STATUS = {
  draft: { label: '草稿', type: 'info' },
  confirmed: { label: '已確認', type: 'success' },
  void: { label: '已作廢', type: 'danger' },
};

export const MOVEMENT_TYPE = {
  purchase: { label: '進貨', type: 'success' },
  sale: { label: '銷貨', type: 'primary' },
  adjust: { label: '盤點調整', type: 'warning' },
  transfer: { label: '調撥', type: 'info' },
  void: { label: '作廢沖回', type: 'danger' },
};

// 報價單、客戶訂單、採購單的狀態
export const DOC_STATUS = {
  open: { label: '進行中', type: 'primary' },
  closed: { label: '已結案', type: 'success' },
  void: { label: '已作廢', type: 'danger' },
};

// 收付款方式：immediate = 單據確認時當場結清
export const PAYMENT_METHODS = {
  cash: { label: '現金', immediate: true },
  card: { label: '刷卡', immediate: true },
  paid_transfer: { label: '轉帳（已收付）', immediate: true },
  credit: { label: '月結', immediate: false },
  remit: { label: '匯款', immediate: false },
  check: { label: '票據', immediate: false },
};
export const methodLabel = (m) => PAYMENT_METHODS[m]?.label || m || '—';

export const COST_FIELDS = [
  { key: 'cost_price', label: '標準進價', hint: '進貨單預設帶入此價格' },
  { key: 'std_cost', label: '標準成本' },
  { key: 'last_cost', label: '最近進價', hint: '進貨入庫時自動更新' },
  { key: 'avg_cost', label: '平均成本' },
];

export const SALE_FIELDS = [
  { key: 'sale_price', label: '零售價' },
  { key: 'list_price', label: '定價' },
  { key: 'wholesale_price', label: '批發價' },
];

export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function monthStart() {
  return `${today().slice(0, 7)}-01`;
}
