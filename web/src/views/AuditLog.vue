<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="filter.q" placeholder="搜尋帳號 / 動作 / 內容" clearable style="width: 260px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 260px" @change="load(1)" />
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <el-button @click="filter.q = 'AI 助手'; load(1)">只看 AI 操作</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border>
        <el-table-column prop="created_at" label="時間" width="170" />
        <el-table-column prop="username" label="帳號" width="120" />
        <el-table-column prop="action" label="動作" width="190" />
        <el-table-column prop="detail" label="內容" min-width="300" />
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { onReturn } from '../utils/keepAlive';
import api from '../api';

const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const filter = reactive({ q: '', range: null });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get('/audit', {
      params: { q: filter.q, from: filter.range?.[0], to: filter.range?.[1], page: page.value, pageSize: pageSize.value },
    });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

onMounted(() => load());
onReturn(() => load());
</script>
