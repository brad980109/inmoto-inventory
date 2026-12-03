<template>
  <el-select
    :model-value="modelValue"
    filterable
    remote
    clearable
    :remote-method="search"
    :loading="loading"
    placeholder="輸入內部料號、廠商料號或品名搜尋"
    style="width: 100%"
    @update:model-value="onSelect"
    @visible-change="(v) => v && !options.length && search('')"
  >
    <el-option v-for="p in options" :key="p.id" :value="p.id" :label="`${p.internal_sku} ${p.name}`">
      <div class="opt">
        <Thumb :src="p.image_path" :size="28" />
        <span class="sku">{{ p.internal_sku }}</span>
        <span class="muted">{{ p.supplier_sku || '-' }}</span>
        <span class="name">{{ p.name }}</span>
        <span class="stock">
          <span v-for="w in wh.list" :key="w.id" :class="cellClass(p.stocks?.[w.id] ?? 0, stockLevel(p.stocks, wh.list), w)">
            {{ w.name }} {{ p.stocks?.[w.id] ?? 0 }}
          </span>
        </span>
      </div>
    </el-option>
  </el-select>
</template>

<script setup>
import { onMounted, ref, watch } from 'vue';
import api from '../api';
import Thumb from './Thumb.vue';
import { useWarehouses, stockLevel, cellClass } from '../stores/warehouses';

const props = defineProps({ modelValue: Number, initial: Object });
const emit = defineEmits(['update:modelValue', 'pick']);

const wh = useWarehouses();
const options = ref(props.initial ? [props.initial] : []);
const loading = ref(false);

onMounted(() => wh.load());

watch(() => props.initial, (v) => {
  if (v && !options.value.some((o) => o.id === v.id)) options.value = [v, ...options.value];
});

async function search(q) {
  loading.value = true;
  try {
    const res = await api.get('/products', { params: { q, active: 1, pageSize: 30 } });
    options.value = res.rows;
  } finally {
    loading.value = false;
  }
}

function onSelect(id) {
  emit('update:modelValue', id);
  emit('pick', options.value.find((o) => o.id === id) || null);
}
</script>

<style scoped>
.opt { display: flex; align-items: center; gap: 10px; }
.sku { font-weight: 600; min-width: 90px; }
.name { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.stock { font-size: 12px; color: #6b7280; display: flex; gap: 8px; }
.opt :deep(.thumb), .opt :deep(.thumb-empty) { flex: none; }
</style>
