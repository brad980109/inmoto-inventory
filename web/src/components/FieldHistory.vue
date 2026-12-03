<template>
  <!-- 有編輯紀錄的欄位：滑鼠移上去顯示改前、改後、誰、什麼時候 -->
  <el-popover v-if="list.length" placement="top-start" :width="340" trigger="hover" :show-after="150" popper-class="field-history-pop">
    <template #reference>
      <span class="fh-ref"><slot /><el-icon class="fh-icon"><Clock /></el-icon></span>
    </template>
    <div class="fh-title">{{ label }}・編輯紀錄</div>
    <div class="fh-list">
      <div v-for="(c, i) in list" :key="i" class="fh-item">
        <div class="fh-meta">{{ c.created_at.slice(0, 16) }}　{{ c.username || '系統' }}<span v-if="c.source">　{{ c.source }}</span></div>
        <div class="fh-change">
          <span class="fh-old">{{ c.old_value ?? '（空白）' }}</span>
          <span class="fh-arrow">→</span>
          <span class="fh-new">{{ c.new_value ?? '（空白）' }}</span>
        </div>
      </div>
    </div>
  </el-popover>
  <span v-else><slot /></span>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  changes: { type: Array, default: () => [] }, // 這個商品所有欄位的紀錄
  field: { type: String, required: true },
  label: { type: String, default: '' },
});
const list = computed(() => props.changes.filter((c) => c.field === props.field));
</script>

<style scoped>
.fh-ref { display: inline-flex; align-items: center; gap: 4px; cursor: help; border-bottom: 1px dashed #B5B5B5; }
.fh-icon { color: var(--ink-4); font-size: 12px; }
.fh-title { font-weight: 650; font-size: 13px; margin-bottom: 8px; }
.fh-list { max-height: 260px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.fh-item { padding-bottom: 8px; border-bottom: 1px solid var(--line-soft); }
.fh-item:last-child { border-bottom: 0; padding-bottom: 0; }
.fh-meta { font-size: 12px; color: var(--ink-4); margin-bottom: 3px; }
.fh-change { font-size: 13px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; word-break: break-all; }
.fh-old { color: var(--ink-3); text-decoration: line-through; }
.fh-arrow { color: var(--ink-4); }
.fh-new { color: var(--ink); font-weight: 600; }
</style>
