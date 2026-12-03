<template>
  <el-select
    :model-value="modelValue"
    filterable
    remote
    clearable
    :remote-method="search"
    :loading="loading"
    :placeholder="placeholder"
    style="width: 100%"
    @update:model-value="(v) => emit('update:modelValue', v)"
    @visible-change="(v) => v && search('')"
  >
    <el-option v-for="p in options" :key="p.id" :value="p.id" :label="p.name" :disabled="!p.active && p.id !== modelValue">
      <span>{{ p.name }}</span>
      <span class="muted" style="margin-left: 8px">{{ [p.code, p.phone].filter(Boolean).join(' · ') }}</span>
    </el-option>
  </el-select>
</template>

<script setup>
import { ref, watch } from 'vue';
import api from '../api';

// 供應商 / 客戶遠端搜尋選單（客戶可能上萬筆，不一次載入）
const props = defineProps({
  modelValue: Number,
  kind: { type: String, required: true }, // supplier | customer
  initial: Object, // { id, name }
  placeholder: { type: String, default: '輸入名稱、代號或電話搜尋' },
});
const emit = defineEmits(['update:modelValue']);

const options = ref(props.initial?.id ? [{ active: 1, ...props.initial }] : []);
const loading = ref(false);

watch(() => props.initial, (v) => {
  if (v?.id && !options.value.some((o) => o.id === v.id)) options.value = [{ active: 1, ...v }, ...options.value];
});

async function search(q) {
  loading.value = true;
  try {
    const rows = await api.get(props.kind === 'supplier' ? '/suppliers' : '/customers', { params: { q, limit: 50 } });
    const keep = options.value.find((o) => o.id === props.modelValue);
    options.value = keep && !rows.some((r) => r.id === keep.id) ? [keep, ...rows] : rows;
  } finally {
    loading.value = false;
  }
}
</script>
