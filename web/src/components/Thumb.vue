<template>
  <el-image v-if="src" :src="src" :preview-src-list="[src]" preview-teleported fit="cover" class="thumb" :style="sizeStyle" />
  <div v-else class="thumb-empty" :style="sizeStyle"><el-icon><Picture /></el-icon></div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({ src: String, size: { type: Number, default: 44 } });
const sizeStyle = computed(() => ({ width: `${props.size}px`, height: `${props.size}px` }));
</script>
