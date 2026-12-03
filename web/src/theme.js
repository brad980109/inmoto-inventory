// 設計系統：主色與語意色。產生 Element Plus 需要的深淺色階（light-3…9、dark-2）
export const PALETTE = {
  primary: '#D7261E', // 伊摩多紅
  success: '#2E7D4F',
  warning: '#D9822B',
  danger: '#C42B1C',
  info: '#6B6B66',
};

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const mix = (hex, target, ratio) => {
  const a = hexToRgb(hex);
  const b = hexToRgb(target);
  return rgbToHex(a.map((v, i) => v + (b[i] - v) * ratio));
};

export function applyTheme() {
  const root = document.documentElement.style;
  for (const [name, hex] of Object.entries(PALETTE)) {
    root.setProperty(`--el-color-${name}`, hex);
    for (const n of [3, 5, 7, 8, 9]) root.setProperty(`--el-color-${name}-light-${n}`, mix(hex, '#ffffff', n / 10));
    root.setProperty(`--el-color-${name}-dark-2`, mix(hex, '#000000', 0.2));
  }
  root.setProperty('--el-color-error', PALETTE.danger);
}
