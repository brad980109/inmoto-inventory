<template>
  <div class="shell" :class="{ collapsed }">
    <aside class="side">
      <router-link to="/" class="brand">
        <img src="/brand/inmoto-mark.png" alt="INMOTO" class="logo" />
        <div v-if="!collapsed" class="brand-text">
          <div class="brand-name">伊摩多</div>
          <div class="brand-sub">INMOTO</div>
        </div>
      </router-link>

      <nav class="nav">
        <template v-for="g in groups" :key="g.title">
          <div v-if="!collapsed && g.title" class="nav-title">{{ g.title }}</div>
          <div v-else-if="g.title" class="nav-sep" />
          <router-link v-for="it in g.items" :key="it.to" :to="navTarget(it.to)" class="nav-item" :class="{ active: isActive(it.to) }">
            <el-tooltip :content="it.label" placement="right" :disabled="!collapsed" :show-after="200">
              <el-icon :size="17"><component :is="it.icon" /></el-icon>
            </el-tooltip>
            <span v-if="!collapsed" class="nav-label">{{ it.label }}</span>
          </router-link>
        </template>
      </nav>

      <!-- AI 助手：點開在側欄旁邊跳出聊天視窗 -->
      <button v-if="auth.isAdmin" class="nav-item ai-nav" :class="{ active: ai?.show }" title="AI 助手" @click="ai?.toggle()">
        <img src="/brand/inmoto-mark.png" alt="" class="ai-nav-logo" />
        <span v-if="!collapsed" class="nav-label">AI 助手</span>
      </button>

      <button class="collapse-btn" :title="collapsed ? '展開選單' : '收合選單'" @click="toggle">
        <el-icon :size="16"><component :is="collapsed ? 'Expand' : 'Fold'" /></el-icon>
        <span v-if="!collapsed">收合選單</span>
      </button>
    </aside>

    <div class="body">
      <header class="top">
        <div class="crumbs">
          <div class="nav-btns">
            <el-tooltip content="上一頁（Alt + ←）" :show-after="500"><el-button circle size="small" icon="ArrowLeft" :disabled="!hist.back" @click="router.back()" /></el-tooltip>
            <el-tooltip content="下一頁（Alt + →）" :show-after="500"><el-button circle size="small" icon="ArrowRight" :disabled="!hist.forward" @click="router.forward()" /></el-tooltip>
          </div>
          <span v-if="section" class="crumb-section">{{ section }}</span>
          <el-icon v-if="section" class="crumb-sep"><ArrowRight /></el-icon>
          <span class="crumb-title">{{ route.meta.title }}</span>
        </div>
        <div class="top-right">
        <el-button icon="Printer" class="print-btn" @click="printPage">列印此頁</el-button>
        <el-dropdown trigger="click" @command="onCommand">
          <button class="user">
            <span class="avatar">{{ initials }}</span>
            <span class="user-meta">
              <span class="user-name">{{ auth.user?.username }}</span>
              <span class="user-role">{{ auth.isAdmin ? '管理員' : '使用者' }}</span>
            </span>
            <el-icon class="user-caret"><ArrowDown /></el-icon>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="password" icon="Lock">修改密碼</el-dropdown-item>
              <el-dropdown-item command="logout" icon="SwitchButton" divided>登出</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        </div>
      </header>
      <main ref="mainEl" class="main">
        <!-- 只在列印時出現的抬頭 -->
        <div class="print-only print-head"><b>伊摩多 INMOTO</b>　{{ section ? section + ' ／ ' : '' }}{{ route.meta.title }}<span>列印時間 {{ printedAt }}　{{ auth.user?.username }}</span></div>
        <!-- 所有頁面切走再回來都不重新整理（含填到一半的單據）；最多保留 30 頁，超過時丟掉最久沒看的 -->
        <router-view v-slot="{ Component, route: r }">
          <keep-alive :max="30">
            <component :is="Component" :key="cacheKey(r.fullPath)" />
          </keep-alive>
        </router-view>
      </main>
    </div>

    <!-- 預覽列印的上方工具列（只在預覽時出現，印出來不會有） -->
    <div class="print-toolbar">
      <span class="pt-title">預覽列印</span>
      <span class="pt-hint">白色區域就是印出來的樣子（A4）</span>
      <span class="pt-seg">
        <button type="button" :class="{ on: orientation === 'portrait' }" @click="orientation = 'portrait'">直式</button>
        <button type="button" :class="{ on: orientation === 'landscape' }" @click="orientation = 'landscape'">橫式</button>
      </span>
      <span style="flex: 1" />
      <button type="button" class="pt-btn" @click="closePreview">關閉（Esc）</button>
      <button type="button" class="pt-btn primary" @click="doPrint">列印</button>
    </div>

    <!-- 掃到的條碼對到多項商品（廠商料號重複）時，選一項 -->
    <el-dialog :model-value="scanChoice.show" :title="`條碼「${scanChoice.code}」對到 ${scanChoice.rows.length} 項商品，請選一項`" width="640px" @close="pickChoice(null)">
      <div class="scan-list">
        <button v-for="p in scanChoice.rows" :key="p.id" type="button" class="scan-item" @click="pickChoice(p)">
          <Thumb :src="p.image_path" :size="44" />
          <span class="scan-text"><b>{{ p.internal_sku }}</b><span>{{ p.name }}</span></span>
          <span class="scan-stock" :class="{ 'zero-stock': !p.stock }">庫存 {{ p.stock }}</span>
        </button>
      </div>
    </el-dialog>

    <AiAssistant v-if="auth.isAdmin" ref="ai" :left="(collapsed ? 68 : 232) + 16" />

    <el-dialog v-model="pwd.show" title="修改密碼" width="420px">
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="舊密碼"><el-input v-model="pwd.oldPassword" type="password" show-password /></el-form-item>
        <el-form-item label="新密碼"><el-input v-model="pwd.newPassword" type="password" show-password /></el-form-item>
        <el-form-item label="確認新密碼"><el-input v-model="pwd.confirm" type="password" show-password /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="pwd.show = false">取消</el-button>
        <el-button type="primary" @click="changePassword">更新密碼</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { printPreview, orientation } from '../utils/printMode';
import { startScanner, scanChoice, pickChoice } from '../utils/scanner';
import Thumb from '../components/Thumb.vue';
import { computed, nextTick, onUnmounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useAuth } from '../stores/auth';
import { NAV } from '../utils/nav';
import { cacheKey } from '../utils/keepAlive';
import AiAssistant from '../components/AiAssistant.vue';

const auth = useAuth();
const route = useRoute();
const router = useRouter();

// 共用的上一頁／下一頁：跟瀏覽器一樣照瀏覽紀錄走（vue-router 會在 history.state 記錄前後頁）
const hist = reactive({ back: false, forward: false });
const syncHist = () => { const s = window.history.state || {}; hist.back = !!s.back; hist.forward = !!s.forward; };
syncHist();
const offHist = router.afterEach(() => nextTick(syncHist));

// 記住每頁的捲動位置，切回快取頁時捲回原處
const mainEl = ref();
const scrolls = {};
const offBefore = router.beforeEach((to, from) => { if (mainEl.value) scrolls[from.fullPath] = mainEl.value.scrollTop; });
// 記住每個選單項目最後停留的頁面（例如商品管理 → 某商品詳細頁）；
// 從別的選單點回來時回到那一頁。已經在該區時再點一次，回到清單／搜尋畫面。
const lastPath = reactive({});
const itemOf = (path) => NAV.flatMap((g) => g.items).filter((i) => (i.to === '/' ? path === '/' : path === i.to || path.startsWith(`${i.to}/`)))
  .sort((a, b) => b.to.length - a.to.length)[0];
const navTarget = (to) => (isActive(to) ? to : lastPath[to] || to);
const remember = (to) => {
  const it = itemOf(to.path);
  if (it) lastPath[it.to] = to.fullPath;
};
remember(router.currentRoute.value);
const offRemember = router.afterEach(remember);
const offAfter = router.afterEach((to) => {
  nextTick(() => { if (mainEl.value) mainEl.value.scrollTop = scrolls[to.fullPath] || 0; });
});
onUnmounted(() => { offBefore(); offAfter(); offRemember(); offHist(); });

const groups = computed(() => NAV.filter((g) => !g.admin || auth.isAdmin));

const isActive = (to) => (to === '/' ? route.path === '/' : route.path === to || route.path.startsWith(`${to}/`));
const section = computed(() => NAV.find((g) => g.items.some((i) => isActive(i.to)))?.title || '');
const initials = computed(() => (auth.user?.username || '?').slice(0, 2).toUpperCase());

// 收合狀態記在瀏覽器
const readCollapsed = () => { try { return localStorage.getItem('nav_collapsed') === '1'; } catch { return false; } };
const collapsed = ref(readCollapsed());
const ai = ref();
// 列印目前畫面（清單、報表、商品頁…）；單據另有 A4 格式的「列印」按鈕
const printedAt = ref('');
function printPage() {
  printedAt.value = new Date().toLocaleString('zh-TW', { hour12: false });
  printPreview.value = true;
  window.scrollTo(0, 0);
}
function doPrint() {
  printedAt.value = new Date().toLocaleString('zh-TW', { hour12: false });
  nextTick(() => window.print());
}
function closePreview() {
  printPreview.value = false;
  nextTick(() => window.dispatchEvent(new Event('resize'))); // 讓表格依原本寬度重新排版
}
const onKey = (e) => { if (e.key === 'Escape' && printPreview.value) closePreview(); };
window.addEventListener('keydown', onKey);
onUnmounted(() => { window.removeEventListener('keydown', onKey); printPreview.value = false; });
// 條碼槍：在單據頁會加入明細（各頁自己處理），其他頁掃到就打開商品資料
const stopScanner = startScanner((p) => { if (p) router.push(`/products/${p.id}`); });
onUnmounted(stopScanner);
// 換頁時自動關掉預覽
router.afterEach(() => { if (printPreview.value) closePreview(); });
function toggle() {
  collapsed.value = !collapsed.value;
  try { localStorage.setItem('nav_collapsed', collapsed.value ? '1' : '0'); } catch { /* ignore */ }
}

const pwd = reactive({ show: false, oldPassword: '', newPassword: '', confirm: '' });

function onCommand(cmd) {
  if (cmd === 'logout') {
    auth.logout();
    router.push('/login');
  } else if (cmd === 'password') {
    Object.assign(pwd, { show: true, oldPassword: '', newPassword: '', confirm: '' });
  }
}

async function changePassword() {
  if (pwd.newPassword !== pwd.confirm) return ElMessage.warning('兩次輸入的新密碼不同');
  await api.post('/auth/change-password', { oldPassword: pwd.oldPassword, newPassword: pwd.newPassword });
  ElMessage.success('密碼已更新');
  pwd.show = false;
}
</script>

<style scoped>
.shell { display: flex; height: 100vh; background: var(--bg); }

/* ---------- 側邊欄：淺灰底，目前位置為白色卡片＋紅色左條 ---------- */
.side {
  width: 232px; flex: none; display: flex; flex-direction: column;
  background: #EBEBEB; color: var(--ink-2);
  transition: width .18s ease;
}
.collapsed .side { width: 68px; }
.brand {
  display: flex; align-items: center; gap: 10px; padding: 0 18px; height: 60px; box-sizing: border-box;
  text-decoration: none;
}
.brand:hover { text-decoration: none; }
.collapsed .brand { justify-content: center; padding: 0; }
.logo { width: 32px; height: 32px; flex: none; object-fit: contain; }
.brand-name { font-size: 15px; font-weight: 700; color: var(--ink); letter-spacing: 2px; line-height: 1.1; }
.brand-sub { font-size: 10px; color: var(--brand); letter-spacing: 3px; margin-top: 3px; font-weight: 700; }

.nav { flex: 1; overflow-y: auto; padding: 4px 10px 12px; scrollbar-width: thin; scrollbar-color: #CFCFCF transparent; }
.nav-title { font-size: 11.5px; font-weight: 600; color: var(--ink-4); padding: 14px 10px 4px; }
.nav-sep { height: 1px; background: #DADADA; margin: 10px 6px; }
.nav-item {
  position: relative; display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 10px; margin: 1px 0;
  color: var(--ink-2); font-size: 14px; font-weight: 500; text-decoration: none; border-radius: 8px;
  transition: background .1s ease, color .1s ease;
}
.nav-item .el-icon { color: #6B6B6B; transition: color .1s ease; }
.nav-item:hover { background: #E0E0E0; color: var(--ink); text-decoration: none; }
.nav-item.active { background: #fff; color: var(--ink); font-weight: 650; box-shadow: 0 1px 0 rgba(0, 0, 0, .06), inset 3px 0 0 var(--brand); }
.nav-item.active .el-icon { color: var(--brand); }
.collapsed .nav-item { justify-content: center; padding: 0; }
.nav-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.ai-nav { margin: 0 10px 6px; border: 0; background: transparent; font: inherit; cursor: pointer; width: calc(100% - 20px); text-align: left; }
.ai-nav-logo { width: 22px; height: 22px; border-radius: 50%; background: #fff; padding: 2px; box-sizing: border-box; object-fit: contain; box-shadow: 0 0 0 1px #DADADA; flex: none; }
.collapse-btn {
  display: flex; align-items: center; gap: 10px; margin: 0 10px 10px; padding: 9px 10px; border: 0; border-radius: 8px;
  background: transparent; color: var(--ink-3); cursor: pointer; font: inherit; font-size: 13px;
}
.collapse-btn:hover { color: var(--ink); background: #E0E0E0; }
.collapsed .collapse-btn { justify-content: center; padding: 9px 0; }

/* ---------- 主區 ---------- */
.body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.top {
  height: 60px; flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: 0 28px; background: var(--bg);
}
.crumbs { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.nav-btns { display: flex; gap: 2px; margin-right: 6px; }
.nav-btns .el-button + .el-button { margin-left: 0; }
.crumb-section { color: var(--ink-3); }
.crumb-sep { color: var(--ink-4); font-size: 11px; }
.crumb-title { color: var(--ink); font-weight: 650; font-size: 18px; }

.user {
  display: flex; align-items: center; gap: 10px; padding: 4px 10px 4px 4px; border-radius: 10px;
  border: 0; background: transparent; cursor: pointer; font: inherit; outline: none;
  transition: background .1s ease;
}
.user:hover { background: #E4E4E4; }
.avatar {
  width: 30px; height: 30px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  background: var(--brand); color: #fff; font-size: 12px; font-weight: 700;
}
.user-meta { display: flex; flex-direction: column; align-items: flex-start; line-height: 1.15; }
.user-name { font-size: 13px; font-weight: 650; color: var(--ink); }
.user-role { font-size: 11px; color: var(--ink-4); }
.user-caret { color: var(--ink-4); font-size: 12px; }

.main { flex: 1; overflow-y: auto; }
.top-right { display: flex; align-items: center; gap: 12px; }
.print-head { font-size: 12px; margin-bottom: 8px; padding-bottom: 6px; border-bottom: 1px solid #999; justify-content: space-between; }
.print-head span { color: #666; }
.main :deep(.page) { padding-top: 4px; }
.scan-list { display: flex; flex-direction: column; gap: 6px; max-height: 60vh; overflow-y: auto; }
.scan-item { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border: 1px solid #E4E4E7; border-radius: 10px; background: #fff; cursor: pointer; text-align: left; font: inherit; }
.scan-item:hover { border-color: #D7261E; background: #FFF5F4; }
.scan-text { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.scan-text span { color: #666; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scan-stock { font-size: 13px; color: #444; white-space: nowrap; }
</style>
