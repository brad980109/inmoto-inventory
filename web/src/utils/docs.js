// 報價單、客戶訂單、採購單共用設定
export const DOC_KINDS = {
  quote: {
    label: '報價單', base: '/quotes', partyKind: 'customer', partyLabel: '客戶', hasWarehouse: false,
    extraDate: 'valid_until', extraLabel: '有效期限', priceKey: 'sale_price', choosePrice: true,
    convert: { action: 'to-order', label: '轉客戶訂單', target: '/cust-orders', needWarehouse: true },
    downstream: { label: '客戶訂單', base: '/cust-orders' },
  },
  custOrder: {
    label: '客戶訂單', base: '/cust-orders', partyKind: 'customer', partyLabel: '客戶', hasWarehouse: true,
    extraDate: 'due_date', extraLabel: '預計出貨日', priceKey: 'sale_price', choosePrice: true, doneLabel: '已出貨',
    convert: { action: 'to-sale', label: '出貨（轉銷貨單）', target: '/sales' },
    downstream: { label: '銷貨單', base: '/sales' },
    upstream: { label: '報價單', base: '/quotes' },
  },
  supplyOrder: {
    label: '採購單', base: '/supply-orders', partyKind: 'supplier', partyLabel: '供應商', hasWarehouse: true,
    extraDate: 'due_date', extraLabel: '預計到貨日', priceKey: 'cost_price', choosePrice: false, doneLabel: '已到貨',
    convert: { action: 'to-purchase', label: '到貨（轉進貨單）', target: '/purchases' },
    downstream: { label: '進貨單', base: '/purchases' },
  },
};
