import { onActivated, reactive } from 'vue';

// 所有頁面都被快取（keep-alive）：切到別頁再回來不會重新建立元件，畫面維持原樣。
// 第一次進來由 onMounted 載入；onReturn 是每次切回來時要做的事（通常是悄悄重抓資料，保留條件與頁碼）。
export function onReturn(fn) {
  let first = true;
  onActivated(() => {
    if (first) { first = false; return; }
    fn();
  });
}

// 快取的鍵＝網址＋版本號。dropCache(網址) 讓該網址下次進來時重新建立
// （例如「新增銷貨單」存檔後，下次再按新增要是空白表單，不是上一張的內容）。
const versions = reactive({});
export const cacheKey = (fullPath) => `${fullPath}#${versions[fullPath] || 0}`;
export function dropCache(fullPath) {
  versions[fullPath] = (versions[fullPath] || 0) + 1;
}
