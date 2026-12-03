<template>
  <!-- 浮動聊天視窗 -->
  <transition name="ai-pop">
  <section v-show="show" class="ai-win" :style="{ left: left + 'px' }">
    <header class="win-head">
      <img src="/brand/inmoto-mark.png" alt="" class="avatar" />
      <div class="head-text"><div class="head-name">AI 助手</div></div>
      <div class="head-actions">
        <button class="icon-btn" title="新對話" @click="newChat"><el-icon :size="18"><EditPen /></el-icon></button>
        <button class="icon-btn" :class="{ on: hist.show }" title="對話紀錄" @click="toggleHistory"><el-icon :size="18"><Clock /></el-icon></button>
        <button v-if="status.canConfigure" class="icon-btn" title="金鑰設定" @click="keyForm.show = !keyForm.show"><el-icon :size="18"><Setting /></el-icon></button>
        <button class="icon-btn" title="縮小" @click="show = false"><el-icon :size="18"><Minus /></el-icon></button>
      </div>
    </header>

    <div v-if="keyForm.show || (!status.configured && status.canConfigure)" class="ai-key">
      <div class="muted">輸入 DeepSeek API 金鑰（只有管理員能設定，存在伺服器上）。留空儲存＝移除金鑰。</div>
      <el-input v-model="keyForm.key" type="password" show-password placeholder="sk-..." size="small" />
      <el-button type="primary" size="small" @click="saveKey">儲存金鑰</el-button>
    </div>
    <div v-else-if="!status.configured" class="ai-warn">AI 助手尚未啟用，請管理員設定 DeepSeek API 金鑰。</div>

    <!-- 對話紀錄：自己的；管理員可切換看其他帳號（唯讀） -->
    <div v-if="hist.show" class="ai-hist">
      <div class="hist-bar">
        <el-select v-if="auth.isAdmin" v-model="hist.userId" size="small" style="width: 120px" @change="loadHistory">
          <el-option label="我的對話" value="" />
          <el-option label="全部帳號" value="all" />
          <el-option v-for="u in hist.users" :key="u.id" :label="u.username" :value="String(u.id)" />
        </el-select>
        <el-input v-model="hist.q" size="small" placeholder="搜尋" clearable prefix-icon="Search"
          @keyup.enter="loadHistory" @clear="loadHistory" />
      </div>
      <div v-loading="hist.loading" class="hist-list">
        <div v-if="!hist.rows.length && !hist.loading" class="muted" style="padding: 20px; text-align: center">沒有對話紀錄</div>
        <button v-for="c in hist.rows" :key="c.id" class="hist-item" :class="{ cur: c.id === conv.id }" @click="openConv(c.id)">
          <img src="/brand/inmoto-mark.png" alt="" class="avatar sm" />
          <span class="hist-text">
            <span class="hist-title">{{ c.title || '（無標題）' }}</span>
            <span class="muted"><template v-if="hist.userId">{{ c.username }}・</template>{{ c.updated_at.slice(5, 16) }}・{{ c.questions }} 則</span>
          </span>
        </button>
      </div>
    </div>

    <div v-show="!hist.show" ref="listEl" class="ai-list">
      <div v-if="!conv.own" class="readonly-bar">
        正在檢視 <b>{{ conv.username }}</b> 的對話（唯讀）
        <el-button link size="small" type="primary" @click="newChat">回到我的對話</el-button>
      </div>

      <template v-for="(m, i) in msgs" :key="i">
        <div v-if="m.created_at && (i === 0 || m.created_at.slice(0, 10) !== msgs[i - 1].created_at?.slice(0, 10))" class="day">
          {{ m.created_at.slice(0, 10) }}
        </div>
        <div class="row" :class="m.role">
          <img v-if="m.role === 'assistant'" src="/brand/inmoto-mark.png" alt="" class="avatar sm" />
          <div class="col">
            <div class="bubble" v-html="render(m.content)" />
            <div v-for="p in m.proposals || []" :key="p.id" class="proposal" :class="p.state">
              <div class="p-title">{{ p.title }}</div>
              <div v-for="(l, j) in p.lines" :key="j" class="p-line">{{ l }}</div>
              <div v-if="p.state === 'pending' && conv.own" class="p-actions">
                <el-button type="primary" size="small" round :loading="p.busy" @click="confirm(p)">確認執行</el-button>
                <el-button size="small" round :disabled="p.busy" @click="cancel(p)">取消</el-button>
              </div>
              <div v-else class="p-result">
                <template v-if="p.state === 'done'">
                  ✓ {{ p.result }}
                  <router-link v-if="p.link" :to="p.link">打開</router-link>
                </template>
                <template v-else-if="p.state === 'cancelled'">已取消</template>
                <template v-else-if="p.state === 'expired'">已失效（沒有執行）</template>
                <template v-else-if="p.state === 'pending'">等待確認</template>
                <template v-else>✗ {{ p.result }}</template>
              </div>
            </div>
          </div>
        </div>
      </template>
      <div v-if="busy" class="row assistant">
        <img src="/brand/inmoto-mark.png" alt="" class="avatar sm" />
        <div class="bubble typing"><i /><i /><i /></div>
      </div>
    </div>

    <form v-if="conv.own && !hist.show" class="ai-input" @submit.prevent="ask()">
      <div class="pill">
        <el-input v-model="text" type="textarea" :autosize="{ minRows: 1, maxRows: 5 }" resize="none"
          placeholder="傳送訊息…" :disabled="!status.configured" @keydown.enter.exact.prevent="ask()" />
        <button v-if="text.trim()" type="submit" class="send" :disabled="busy || !status.configured">傳送</button>
      </div>
    </form>
  </section>
  </transition>
</template>

<script setup>
import { nextTick, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useAuth } from '../stores/auth';

// 視窗貼在左側選單旁邊（left = 側欄寬度 + 間距）
defineProps({ left: { type: Number, default: 248 } });

const show = ref(false);
const text = ref('');
const busy = ref(false);
const msgs = ref([]); // { role, content, proposals? }
const listEl = ref();
const status = reactive({ configured: true, canConfigure: false });
const keyForm = reactive({ show: false, key: '' });
const auth = useAuth();
// 目前顯示的對話：id=null 表示新對話；own=false 表示管理員在看別人的（唯讀）
const conv = reactive({ id: null, own: true, username: '' });
const hist = reactive({ show: false, rows: [], loading: false, q: '', userId: '', users: [] });
let loadedLatest = false;

async function loadStatus() {
  Object.assign(status, await api.get('/ai/status', { silent: true }).catch(() => ({ configured: false })));
}

function toggle() {
  show.value = !show.value;
  if (!show.value) return;
  loadStatus();
  // 第一次打開：接續自己最近一段對話
  if (!loadedLatest) {
    loadedLatest = true;
    api.get('/ai/conversations', { params: { limit: 1 }, silent: true })
      .then((rows) => { if (rows[0] && !msgs.value.length) openConv(rows[0].id); })
      .catch(() => {});
  }
}

async function openConv(id) {
  const c = await api.get(`/ai/conversations/${id}`);
  Object.assign(conv, { id: c.id, own: c.own, username: c.username });
  msgs.value = c.messages.map((m) => ({ ...m, proposals: m.proposals.map((p) => ({ ...p, busy: false })) }));
  hist.show = false;
  scrollDown();
}

function newChat() {
  Object.assign(conv, { id: null, own: true, username: '' });
  msgs.value = [];
  hist.show = false;
}

async function loadHistory() {
  hist.loading = true;
  try {
    hist.rows = await api.get('/ai/conversations', { params: { user_id: hist.userId || undefined, q: hist.q || undefined, limit: 100 } });
  } finally {
    hist.loading = false;
  }
}

function toggleHistory() {
  hist.show = !hist.show;
  if (!hist.show) return;
  loadHistory();
  if (auth.isAdmin && !hist.users.length) api.get('/ai/users', { silent: true }).then((u) => { hist.users = u; }).catch(() => {});
}

const scrollDown = () => nextTick(() => { if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight; });

async function ask(q) {
  const content = (q ?? text.value).trim();
  if (!content || busy.value) return;
  text.value = '';
  msgs.value.push({ role: 'user', content });
  busy.value = true;
  scrollDown();
  try {
    const res = await api.post('/ai/chat', { conversation_id: conv.id, message: content }, { timeout: 180000 });
    conv.id = res.conversation_id;
    msgs.value.push({
      role: 'assistant', content: res.reply,
      proposals: (res.proposals || []).map((p) => ({ ...p, state: 'pending', busy: false })),
    });
  } catch (e) {
    msgs.value.push({ role: 'assistant', content: `（發生錯誤：${e.message}）` });
  } finally {
    busy.value = false;
    scrollDown();
  }
}

async function confirm(p) {
  p.busy = true;
  try {
    const res = await api.post(`/ai/proposals/${p.id}/confirm`, null, { silent: true });
    Object.assign(p, { state: 'done', result: res.message, link: res.link });
    ElMessage.success(res.message);
  } catch (e) {
    Object.assign(p, { state: 'error', result: e.message });
  } finally {
    p.busy = false;
  }
}

async function cancel(p) {
  p.state = 'cancelled';
  api.post(`/ai/proposals/${p.id}/cancel`, null, { silent: true }).catch(() => {});
}

async function saveKey() {
  const res = await api.put('/ai/key', { key: keyForm.key });
  keyForm.key = '';
  keyForm.show = false;
  ElMessage.success(res.configured ? '已儲存金鑰' : '已移除金鑰');
  loadStatus();
}

// 簡單排版：跳脫 HTML 後只處理 **粗體** 與 `程式碼`，換行由 CSS 保留
function render(s) {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^#{1,4}\s*/gm, '');
}

onMounted(loadStatus);
// 從左側選單的「AI 助手」開關
defineExpose({ toggle, show });
</script>

<style scoped>


/* 頭像（AI 的圓形圖示） */
.avatar {
  flex: none; width: 34px; height: 34px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  background: #fff; box-shadow: 0 0 0 1px #E6E6E6; padding: 3px; box-sizing: border-box; object-fit: contain;
}
.avatar.sm { width: 26px; height: 26px; }
.avatar.lg { width: 76px; height: 76px; }

/* 浮動視窗 */
.ai-win {
  position: fixed; bottom: 16px; z-index: 2100;
  width: 380px; height: min(620px, calc(100vh - 100px)); max-width: calc(100vw - 32px);
  display: flex; flex-direction: column; overflow: hidden;
  background: #fff; border-radius: 18px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, .06), 0 8px 40px rgba(0, 0, 0, .20);
}
.ai-pop-enter-active, .ai-pop-leave-active { transition: transform .2s ease, opacity .2s ease; }
.ai-pop-enter-from, .ai-pop-leave-to { transform: translateY(24px); opacity: 0; }

.win-head { display: flex; align-items: center; gap: 10px; padding: 10px 8px 10px 14px; border-bottom: 1px solid #EFEFEF; }
.head-text { flex: 1; min-width: 0; }
.head-name { font-size: 15px; font-weight: 650; color: var(--ink); }
.head-actions { display: flex; align-items: center; }
.icon-btn { width: 34px; height: 34px; border: 0; background: transparent; border-radius: 50%; color: var(--ink); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.icon-btn:hover { background: #F2F2F2; }
.icon-btn.on { color: #0095F6; }

.ai-key { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; background: var(--surface-2); border-bottom: 1px solid #EFEFEF; }
.ai-warn { padding: 10px 16px; font-size: 13px; background: var(--amber-bg); color: var(--amber); }

/* 訊息列表 */
.ai-list { flex: 1; overflow-y: auto; padding: 14px 14px 8px; display: flex; flex-direction: column; gap: 6px; }
.row { display: flex; align-items: flex-end; gap: 8px; }
.row.user { justify-content: flex-end; }
.col { display: flex; flex-direction: column; gap: 6px; max-width: 78%; }
.row.user .col { align-items: flex-end; }
.bubble { padding: 8px 14px; border-radius: 22px; font-size: 14px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.user .bubble { background: #3797F0; color: #fff; }
.assistant .bubble { background: #EFEFEF; color: var(--ink); }
.bubble :deep(code) { font-family: var(--mono); font-size: .92em; background: rgba(0, 0, 0, .06); padding: 0 3px; border-radius: 4px; }
.bubble :deep(b) { font-weight: 650; }
.day { align-self: center; font-size: 12px; color: var(--ink-4); margin: 10px 0 4px; }

/* 輸入中動畫 */
.typing { display: flex; gap: 4px; padding: 13px 16px; }
.typing i { width: 7px; height: 7px; border-radius: 50%; background: #A8A8A8; animation: bounce 1.2s infinite ease-in-out; }
.typing i:nth-child(2) { animation-delay: .15s; }
.typing i:nth-child(3) { animation-delay: .3s; }
@keyframes bounce { 0%, 60%, 100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-4px); opacity: 1; } }


/* 提案卡 */
.proposal { border: 1px solid #DBDBDB; border-radius: 16px; background: #fff; padding: 10px 14px; font-size: 13px; width: 100%; box-sizing: border-box; }
.proposal.pending { border-color: #F2B8B4; }
.p-title { font-weight: 700; margin-bottom: 4px; }
.p-line { color: var(--ink-2); line-height: 1.6; }
.p-actions { display: flex; gap: 8px; margin-top: 10px; }
.p-result { margin-top: 8px; font-weight: 600; color: var(--ink-3); display: flex; gap: 10px; }
.proposal.done .p-result { color: #1F6B3F; }
.proposal.error .p-result { color: var(--red); }

/* 對話紀錄 */
.ai-hist { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.hist-bar { display: flex; gap: 8px; padding: 10px 14px; }
.hist-list { flex: 1; overflow-y: auto; }
.hist-item { width: 100%; display: flex; align-items: center; gap: 12px; text-align: left; border: 0; background: #fff; padding: 9px 16px; font: inherit; cursor: pointer; }
.hist-item:hover { background: #FAFAFA; }
.hist-item.cur { background: #F2F2F2; }
.hist-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.hist-title { font-size: 14px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.readonly-bar { background: var(--amber-bg); border-radius: 12px; padding: 6px 12px; font-size: 12.5px; display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }

/* 輸入列：圓角膠囊 */
.ai-input { padding: 10px 14px 14px; }
.pill { display: flex; align-items: flex-end; gap: 8px; border: 1px solid #DBDBDB; border-radius: 22px; padding: 4px 6px 4px 14px; }
.pill:focus-within { border-color: #A8A8A8; }
.pill :deep(.el-textarea__inner) { box-shadow: none !important; padding: 6px 0; background: transparent; font-size: 14px; line-height: 1.5; }
.send { border: 0; background: none; color: #0095F6; font: inherit; font-size: 14px; font-weight: 650; cursor: pointer; padding: 6px 8px; }
.send:hover { color: #00376B; }
.send:disabled { opacity: .4; cursor: default; }
</style>
