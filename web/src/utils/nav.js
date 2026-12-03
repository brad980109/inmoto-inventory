// 系統所有功能（側邊欄與首頁共用）
// color：首頁圖示的配色 [背景, 前景]
export const NAV = [
  { title: '', items: [{ to: '/', label: '首頁', icon: 'HomeFilled', home: false }] },
  {
    title: '商品與庫存',
    color: ['#EEF2FD', '#3E63DD'],
    items: [
      { to: '/products', label: '商品管理', icon: 'Goods', desc: '商品資料、圖片、各倉庫存' },
      { to: '/categories', label: '商品分類', icon: 'CollectionTag', desc: '管理商品分類' },
      { to: '/transfers', label: '調撥單', icon: 'Switch', desc: '倉庫之間移貨' },
      { to: '/inventory', label: '庫存異動與盤點', icon: 'EditPen', desc: '異動紀錄、盤點調整' },
    ],
  },
  {
    title: '進貨',
    color: ['#FFF4E8', '#C66F1A'],
    items: [
      { to: '/supply-orders', label: '採購單', icon: 'Memo', desc: '向供應商下單、追蹤到貨' },
      { to: '/purchases', label: '進貨單', icon: 'Van', desc: '進貨入庫、進貨退出' },
      { to: '/suppliers', label: '供應商', icon: 'OfficeBuilding', desc: '供應商資料' },
    ],
  },
  {
    title: '銷貨',
    color: ['#EAF7F1', '#1F9D6B'],
    items: [
      { to: '/quotes', label: '報價單', icon: 'Tickets', desc: '報價、轉客戶訂單' },
      { to: '/cust-orders', label: '客戶訂單', icon: 'Document', desc: '接單、分批出貨' },
      { to: '/sales', label: '銷貨單', icon: 'Sell', desc: '出貨、銷貨退回' },
      { to: '/customers', label: '客戶', icon: 'User', desc: '客戶資料' },
    ],
  },
  {
    title: '帳款',
    admin: true,
    color: ['#F3EEFD', '#7A4FD6'],
    items: [
      { to: '/receivables', label: '應收帳款', icon: 'Wallet', desc: '客戶未收金額' },
      { to: '/receipts', label: '收款單', icon: 'Money', desc: '收款與沖帳紀錄' },
      { to: '/payables', label: '應付帳款', icon: 'CreditCard', desc: '供應商未付金額' },
      { to: '/payments', label: '付款單', icon: 'Coin', desc: '付款與沖帳紀錄' },
    ],
  },
  {
    title: '分析',
    admin: true,
    color: ['#EDF6FB', '#2A7FB0'],
    items: [{ to: '/reports', label: '報表', icon: 'DataAnalysis', desc: '銷售、進貨、庫存報表' }],
  },
  {
    title: '系統管理',
    admin: true,
    color: ['#F1F2F4', '#4B5563'],
    items: [
      { to: '/users', label: '帳號管理', icon: 'UserFilled', desc: '同事帳號與權限' },
      { to: '/audit', label: '操作紀錄', icon: 'List', desc: '誰在什麼時候做了什麼' },
      { to: '/system', label: '系統更新', icon: 'Refresh', desc: '檢查並安裝新版' },
    ],
  },
];
