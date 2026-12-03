import { defineStore } from 'pinia';
import api from '../api';

export const useWarehouses = defineStore('warehouses', {
  state: () => ({ list: [], loaded: false }),
  actions: {
    async load() {
      if (!this.loaded) {
        this.list = await api.get('/warehouses');
        this.loaded = true;
      }
      return this.list;
    },
  },
});

/** 缺貨等級：all = 全部倉庫都是 0（紅）、partial = 部分倉庫是 0（黃）、null = 都有貨 */
export function stockLevel(stocks, list) {
  const alertList = list.filter((w) => w.alert);
  if (!stocks || !alertList.length) return null;
  const zeros = alertList.filter((w) => (stocks[w.id] ?? 0) === 0).length;
  if (zeros === 0) return null;
  return zeros === alertList.length ? 'all' : 'partial';
}

export const levelRowClass = (level) => (level === 'all' ? 'row-zero' : level === 'partial' ? 'row-partial' : '');

/** 單一倉的數字顏色：該倉為 0 時，依整體等級標紅或標黃 */
export const cellClass = (qty, level, w) => (qty === 0 && level && (!w || w.alert) ? (level === 'all' ? 'zero-stock' : 'partial-stock') : '');
