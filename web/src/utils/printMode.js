import { nextTick, ref, watch } from 'vue';

// 「列印此頁」的預覽狀態：preview = 使用者按了列印此頁；native = 瀏覽器正在列印（含直接按 Ctrl+P）
export const printPreview = ref(false);
const nativePrinting = ref(false);
// 需要在列印時改變內容的頁面（例如報表要印全部，不分頁）看這個
export const printView = ref(false);
// 紙張方向：portrait 直式 / landscape 橫式
export const orientation = ref('portrait');

// 紙張方向交給瀏覽器的 @page
const pageStyle = document.createElement('style');
document.head.appendChild(pageStyle);
const applyOrientation = () => {
  // 只在主畫面預覽／列印時才設定，不影響單據、條碼標籤等獨立列印頁
  pageStyle.textContent = printView.value ? `@page { size: A4 ${orientation.value}; margin: 10mm; }` : '';
  document.body.classList.toggle('print-landscape', orientation.value === 'landscape');
};

// 表格比紙還寬時，整個等比例縮小到剛好放得下（不會被切掉右邊的欄位）
const tables = () => [...document.querySelectorAll('.main .el-table')];
function ratios() {
  return tables().map((t) => {
    t.style.zoom = '';
    const inner = t.querySelector('.el-table__body') || t.querySelector('table');
    const avail = t.parentElement?.clientWidth || 0;
    const need = inner?.offsetWidth || 0;
    return { t, r: avail && need > avail + 2 ? avail / need : 1 };
  });
}
function fitTables() {
  for (const { t, r } of ratios()) if (r < 1) t.style.zoom = String(Math.max(0.4, r));
}

// 剛打開預覽：直式放不下（要縮到 80% 以下）就自動改橫式
function autoOrient() {
  orientation.value = 'portrait';
  applyOrientation();
  const min = Math.min(1, ...ratios().map((x) => x.r));
  if (min < 0.8) { orientation.value = 'landscape'; applyOrientation(); }
  fitTables();
}

const sync = () => {
  const was = printView.value;
  printView.value = printPreview.value || nativePrinting.value;
  document.body.classList.toggle('print-mode', printView.value);
  if (printView.value && !was) {
    autoOrient();
    nextTick(() => setTimeout(autoOrient, 200)); // 報表改成印全部後，等表格重新排好再量一次
  } else if (!printView.value) {
    applyOrientation();
    tables().forEach((t) => { t.style.zoom = ''; });
    window.dispatchEvent(new Event('resize')); // 讓表格依原本寬度重新排版
  }
};
watch([printPreview, nativePrinting], sync);
watch(orientation, () => { applyOrientation(); if (printView.value) nextTick(fitTables); });
applyOrientation();

const inMainLayout = () => !!document.querySelector('.main');
window.addEventListener('beforeprint', () => { if (!inMainLayout()) return; nativePrinting.value = true; sync(); });
window.addEventListener('afterprint', () => { nativePrinting.value = false; });
