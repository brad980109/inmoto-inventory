<template>
  <div class="page">
    <div class="drafts">
      <span class="section-title">待處理草稿</span>
      <router-link v-for="x in drafts" :key="x.to" :to="x.to" class="draft" :class="{ has: x.count }">
        <span>{{ x.label }}</span>
        <b class="num">{{ x.count }}</b>
      </router-link>
    </div>

    <!-- 所有功能：像手機桌面的大圖示 -->
    <div class="groups">
      <section v-for="(g, gi) in featureGroups" :key="g.title" class="group">
        <div class="group-title">{{ g.title }}</div>
        <div class="apps">
          <router-link v-for="it in g.items" :key="it.to" :to="it.to" class="app" :title="it.desc">
            <span class="app-icon" :style="{ background: TONES[gi % TONES.length].bg, color: TONES[gi % TONES.length].fg }">
              <el-icon :size="30"><component :is="it.icon" /></el-icon>
              <b v-if="draftBadge[it.to]" class="badge num">{{ draftBadge[it.to] }}</b>
            </span>
            <span class="app-name">{{ it.label }}</span>
          </router-link>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { onReturn } from '../utils/keepAlive';
import api from '../api';
import { NAV } from '../utils/nav';
import { useAuth } from '../stores/auth';

const auth = useAuth();
const d = ref({});

const featureGroups = computed(() => NAV.filter((g) => g.title && (!g.admin || auth.isAdmin)));

const drafts = computed(() => [
  { label: '進貨單', count: d.value.draftCount?.purchase || 0, to: '/purchases' },
  { label: '銷貨單', count: d.value.draftCount?.sale || 0, to: '/sales' },
  { label: '調撥單', count: d.value.draftCount?.transfer || 0, to: '/transfers' },
]);

// 每個功能群組一個顏色（淡底＋深色圖示）
const TONES = [
  { bg: '#FDECEA', fg: '#C42B1C' },
  { bg: '#E6F1FB', fg: '#185FA5' },
  { bg: '#E8F5EC', fg: '#1F6B3F' },
  { bg: '#FFF3DB', fg: '#8A5A00' },
  { bg: '#EEEDFE', fg: '#534AB7' },
  { bg: '#EEEEEE', fg: '#444441' },
];
// 有草稿的單據，在圖示右上角顯示紅色數字（像手機通知）
const draftBadge = computed(() => Object.fromEntries(drafts.value.filter((x) => x.count).map((x) => [x.to, x.count])));

const loadDash = async () => { d.value = await api.get('/reports/dashboard'); };
onReturn(loadDash);
onMounted(async () => {
  d.value = await api.get('/reports/dashboard');
});
</script>

<style scoped>
/* 草稿 */
.drafts { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 12px 16px; background: #fff; border-radius: var(--radius); box-shadow: var(--shadow-sm); }
.drafts .section-title { margin-right: 10px; }
.draft { display: inline-flex; align-items: center; gap: 8px; padding: 5px 6px 5px 12px; background: var(--surface-2); border-radius: 20px; color: var(--ink-2); font-size: 13.5px; text-decoration: none; }
.draft b { min-width: 22px; height: 22px; padding: 0 7px; box-sizing: border-box; border-radius: 11px; background: #E3E3E3; color: var(--ink-3); font-size: 12px; display: flex; align-items: center; justify-content: center; }
.draft.has b { background: var(--brand); color: #fff; }
.draft:hover { background: #EBEBEB; color: var(--ink); text-decoration: none; }

/* 功能目錄：手機桌面風格的大圖示 */
.groups { margin-top: 16px; display: flex; flex-direction: column; gap: 14px; }
.group { background: #fff; border-radius: 16px; box-shadow: var(--shadow-sm); padding: 16px 12px 10px; }
.group-title { font-size: 15px; font-weight: 650; color: var(--ink); padding: 0 8px 10px; }
.apps { display: grid; grid-template-columns: repeat(auto-fill, 112px); gap: 4px 8px; }
.app { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 10px 4px 12px; border-radius: 14px; text-decoration: none; color: var(--ink); }
.app:hover { background: var(--surface-2); text-decoration: none; color: var(--ink); }
.app-icon {
  position: relative; width: 64px; height: 64px; border-radius: 18px;
  display: flex; align-items: center; justify-content: center; transition: transform .12s ease;
}
.app:hover .app-icon { transform: translateY(-2px); }
.app:active .app-icon { transform: scale(.95); }
.app-name { font-size: 14px; font-weight: 600; text-align: center; line-height: 1.3; }
.badge {
  position: absolute; top: -6px; right: -6px; min-width: 22px; height: 22px; padding: 0 6px; box-sizing: border-box;
  border-radius: 11px; background: var(--brand); color: #fff; font-size: 12px; font-weight: 700;
  display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 2px #fff;
}
</style>
