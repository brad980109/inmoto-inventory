import axios from 'axios';
import { ElMessage } from 'element-plus';

const TOKEN_KEY = 'inv_token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

const api = axios.create({ baseURL: '/api', timeout: 30000 });

api.interceptors.request.use((config) => {
  const t = tokenStore.get();
  if (t) config.headers.Authorization = `Bearer ${t}`;
  return config;
});

api.interceptors.response.use(
  (res) => res.data,
  async (err) => {
    let message = err.response?.data?.message;
    // blob 回應（下載）時錯誤訊息在 blob 裡
    if (!message && err.response?.data instanceof Blob) {
      try { message = JSON.parse(await err.response.data.text()).message; } catch { /* ignore */ }
    }
    message ||= err.message || '發生錯誤';
    if (err.response?.status === 401 && !err.config.url.includes('/auth/login')) {
      tokenStore.clear();
      if (location.pathname !== '/login') location.href = '/login';
    }
    if (!err.config?.silent) ElMessage.error(message);
    return Promise.reject(Object.assign(err, { message }));
  },
);

/** 下載 Excel：帶 token 取得 blob 後觸發下載 */
export async function download(url, params = {}) {
  const res = await axios.get(`/api${url}`, {
    params: { ...params, format: 'xlsx' },
    responseType: 'blob',
    headers: { Authorization: `Bearer ${tokenStore.get()}` },
  }).catch(async (err) => {
    let msg = '匯出失敗';
    try { msg = JSON.parse(await err.response.data.text()).message; } catch { /* ignore */ }
    ElMessage.error(msg);
    throw err;
  });
  const cd = res.headers['content-disposition'] || '';
  const m = cd.match(/filename\*=UTF-8''([^;]+)/);
  const name = m ? decodeURIComponent(m[1]) : 'export.xlsx';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(res.data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default api;
