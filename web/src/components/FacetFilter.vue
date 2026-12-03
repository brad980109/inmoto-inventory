<template>
  <div class="facets" :class="{ busy: loading }">
    <!-- 分類 -->
    <section>
      <div class="sec-head">
        <span class="sec-title">分類</span>
        <el-input v-model="kwCat" size="small" placeholder="找分類" clearable prefix-icon="Search" class="sec-search" />
      </div>
      <div class="chips">
        <button v-for="c in shownCats" :key="c.id" type="button" class="chip" :class="{ on: filter.category_id === c.id }" @click="pickCat(c.id)">
          {{ c.name }}<span class="cnt">{{ c.c }}</span>
        </button>
        <span v-if="!catList.length" class="empty">沒有符合的分類</span>
      </div>
      <button v-if="catList.length > LIMIT && !kwCat" type="button" class="more" @click="allCats = !allCats">
        {{ allCats ? '收起' : `顯示全部 ${catList.length} 個分類` }}
      </button>
    </section>

    <!-- 品牌 -->
    <section>
      <div class="sec-head">
        <span class="sec-title">品牌</span>
        <el-input v-model="kwBrand" size="small" placeholder="找品牌" clearable prefix-icon="Search" class="sec-search" />
      </div>
      <div v-if="brandList.length > LIMIT && !kwBrand" class="letters">
        <button type="button" :class="{ on: !letter }" @click="letter = ''">常用</button>
        <button v-for="l in letters" :key="l" type="button" :class="{ on: letter === l }" @click="letter = l">{{ l }}</button>
      </div>
      <div class="chips">
        <button v-for="b in shownBrands" :key="b.name" type="button" class="chip" :class="{ on: sameBrand(b.name) }" @click="pickBrand(b.name)">
          {{ b.name }}<span class="cnt">{{ b.c }}</span>
        </button>
        <span v-if="!brandList.length" class="empty">沒有符合的品牌</span>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import api from '../api';

// filter：商品管理的篩選條件（直接修改），選了就 emit('change')
const props = defineProps({ filter: { type: Object, required: true } });
const emit = defineEmits(['change']);

const LIMIT = 24; // 預設只列出商品數最多的前幾個
const loading = ref(false);
const cats = ref([]);
const brands = ref([]);
const kwCat = ref('');
const kwBrand = ref('');
const allCats = ref(false);
const letter = ref('');

const has = (s, kw) => s.toLowerCase().includes(kw.trim().toLowerCase());
const catList = computed(() => (kwCat.value ? cats.value.filter((c) => has(c.name, kwCat.value)) : cats.value));
const shownCats = computed(() => (kwCat.value || allCats.value ? catList.value : withSelected(catList.value.slice(0, LIMIT), cats.value, (c) => c.id === props.filter.category_id)));

const brandList = computed(() => (kwBrand.value ? brands.value.filter((b) => has(b.name, kwBrand.value)) : brands.value));
const firstChar = (n) => { const ch = n.trim()[0]?.toUpperCase() || '#'; return /[A-Z]/.test(ch) ? ch : '#'; };
const letters = computed(() => [...new Set(brands.value.map((b) => firstChar(b.name)))].sort((a, b) => (a === '#') - (b === '#') || a.localeCompare(b)));
const shownBrands = computed(() => {
  if (kwBrand.value) return brandList.value;
  if (letter.value) return brands.value.filter((b) => firstChar(b.name) === letter.value).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return withSelected(brands.value.slice(0, LIMIT), brands.value, (b) => sameBrand(b.name));
});

// 已選的項目不在前幾名裡時，也要顯示出來
function withSelected(top, all, isSel) {
  if (top.some(isSel)) return top;
  const sel = all.find(isSel);
  return sel ? [sel, ...top] : top;
}
const sameBrand = (n) => !!props.filter.brand && n.toUpperCase() === props.filter.brand.toUpperCase();

function pickCat(id) {
  props.filter.category_id = props.filter.category_id === id ? null : id;
  emit('change');
}
function pickBrand(name) {
  props.filter.brand = sameBrand(name) ? '' : name;
  emit('change');
}

// 依目前條件重新計算每個選項的數量（另一邊選了什麼，這邊就只剩有交集的）
let seq = 0;
async function refresh() {
  const my = ++seq;
  loading.value = true;
  try {
    const { q, brand, category_id, active, in_stock, zero } = props.filter;
    const r = await api.get('/products/facets', { params: { q, brand, category_id, active, in_stock, zero } });
    if (my !== seq) return;
    cats.value = r.categories;
    brands.value = r.brands;
  } finally {
    if (my === seq) loading.value = false;
  }
}
watch(() => [props.filter.q, props.filter.brand, props.filter.category_id, props.filter.active, props.filter.in_stock, props.filter.zero], refresh, { immediate: true });

defineExpose({ refresh });
</script>

<style scoped>
.facets { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; min-height: 120px; }
section { min-width: 0; }
.busy { opacity: .55; transition: opacity .15s; pointer-events: none; }
.sec-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.sec-title { font-weight: 600; font-size: 14px; white-space: nowrap; }
.sec-search { width: 160px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; align-content: flex-start; }
.chip {
  border: 1px solid #E4E4E7; background: #fff; border-radius: 999px; padding: 4px 10px; font-size: 13px;
  cursor: pointer; color: #333; display: inline-flex; align-items: center; gap: 5px; line-height: 1.4;
  transition: background .15s, border-color .15s;
}
.chip:hover { border-color: #D7261E; color: #D7261E; }
.chip .cnt { font-size: 11px; color: #999; }
.chip.on { background: #D7261E; border-color: #D7261E; color: #fff; }
.chip.on .cnt { color: rgba(255,255,255,.8); }
.more { margin-top: 8px; border: 0; background: none; color: #D7261E; cursor: pointer; font-size: 13px; padding: 0; }
.letters { display: flex; flex-wrap: wrap; gap: 2px; margin-bottom: 8px; }
.letters button { border: 0; background: none; cursor: pointer; font-size: 12px; min-width: 22px; height: 22px; border-radius: 6px; color: #666; padding: 0 5px; }
.letters button:hover { background: #F1F1F1; }
.letters button.on { background: #D7261E; color: #fff; }
.empty { color: #aaa; font-size: 13px; }
@media (max-width: 900px) { .facets { grid-template-columns: 1fr; } }
</style>
