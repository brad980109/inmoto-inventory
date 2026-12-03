<template>
  <div class="page">
    <div class="card">
      <div class="head">
        <div>
          <div class="label">目前版本</div>
          <div v-if="ver.git" class="ver">
            <b>{{ ver.hash }}</b>
            <span class="date">{{ fmt(ver.date) }}</span>
            <span class="msg">{{ ver.message }}</span>
          </div>
          <div v-else-if="ver.git === false" class="ver muted">這台不是用 git 安裝的，無法線上更新</div>
        </div>
        <div class="btns">
          <el-button icon="Search" :loading="checking" :disabled="!ver.git || st.running" @click="check">檢查更新</el-button>
          <el-button type="primary" icon="Download" :loading="st.running" :disabled="!ver.git || !newer.length" @click="doUpdate">
            {{ st.running ? '更新中…' : '立即更新' }}
          </el-button>
        </div>
      </div>

      <el-alert v-if="ver.git && !ver.supervised" type="warning" :closable="false" show-icon class="mt"
        title="這台目前不是用「npm run serve」啟動的，更新完需要手動重新啟動系統。" />

      <template v-if="checked">
        <el-empty v-if="!newer.length" description="已經是最新版" :image-size="80" />
        <div v-else class="mt">
          <div class="label">有 {{ newer.length }} 項更新</div>
          <ul class="commits">
            <li v-for="c in newer" :key="c.hash"><span class="date">{{ fmt(c.date) }}</span>{{ c.message }}</li>
          </ul>
        </div>
      </template>
    </div>

    <div v-if="st.log.length" class="card mt">
      <div class="label">更新過程</div>
      <pre class="log" ref="logEl">{{ st.log.join('\n') }}</pre>
      <el-alert v-if="st.error" type="error" :closable="false" show-icon class="mt"
        title="更新失敗，系統仍在使用舊版程式。資料庫已在更新前備份。請把上面的訊息截圖給開發人員。" />
    </div>
  </div>
</template>

<script setup>
import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';

const ver = reactive({ git: null });
const st = reactive({ running: false, done: false, error: null, log: [], restarting: false });
const newer = ref([]);
const checked = ref(false);
const checking = ref(false);
const logEl = ref();
let timer = null;

const fmt = (d) => (d ? d.slice(0, 16).replace('T', ' ') : '');

async function loadVersion() { Object.assign(ver, await api.get('/system/version')); }

async function check() {
  checking.value = true;
  try {
    const r = await api.get('/system/check');
    newer.value = r.commits;
    checked.value = true;
  } finally { checking.value = false; }
}

// 重新啟動期間伺服器會短暫斷線，用 fetch 自己輪詢，避免跳出一堆錯誤訊息
async function quietGet(url) {
  const r = await fetch(`/api${url}`, { headers: { Authorization: `Bearer ${localStorage.getItem('inv_token')}` }, cache: 'no-store' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

async function poll() {
  try {
    if (st.restarting) {
      const v = await quietGet('/system/version');
      if (v.hash && v.hash !== ver.hash) {
        ElMessage.success('更新完成，重新載入新版畫面');
        setTimeout(() => window.location.reload(), 800);
        return;
      }
    } else {
      Object.assign(st, await quietGet('/system/update'));
      await nextTick();
      if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight;
      if (!st.running && !st.restarting) {
        if (st.done && !st.error) { await loadVersion(); await check(); }
        return;
      }
    }
  } catch { /* 重啟中，連不上是正常的 */ }
  timer = setTimeout(poll, 1500);
}

async function doUpdate() {
  await ElMessageBox.confirm(
    `要安裝 ${newer.value.length} 項更新嗎？更新期間（約 1～3 分鐘）系統會短暫斷線，請先通知同事存好正在編輯的單據。`,
    '系統更新', { type: 'warning', confirmButtonText: '開始更新', cancelButtonText: '取消' },
  );
  await api.post('/system/update');
  st.running = true;
  st.log = [];
  st.error = null;
  poll();
}

onMounted(async () => {
  await loadVersion();
  Object.assign(st, await api.get('/system/update'));
  if (st.running) poll();
  if (ver.git) check().catch(() => {});
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.label { font-size: 13px; color: #888; margin-bottom: 6px; }
.ver { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; font-size: 15px; }
.ver.muted { color: #999; }
.date { color: #999; font-size: 12px; margin-right: 8px; }
.btns { display: flex; gap: 8px; }
.mt { margin-top: 14px; }
.commits { margin: 0; padding-left: 18px; line-height: 1.9; }
.log { background: #1E1E1E; color: #DDD; border-radius: 8px; padding: 12px; font-size: 12px; max-height: 360px; overflow: auto; white-space: pre-wrap; margin: 0; }
</style>
