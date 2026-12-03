<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="filter.q" placeholder="搜尋單號 / 料號 / 品名" clearable style="width: 240px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <el-select v-model="filter.warehouse_id" placeholder="全部倉庫" clearable style="width: 120px" @change="load(1)">
          <el-option v-for="w in wh.list" :key="w.id" :label="w.name" :value="w.id" />
        </el-select>
        <el-select v-model="filter.status" placeholder="全部狀態" clearable style="width: 120px" @change="load(1)">
          <el-option v-for="(s, k) in STATUS" :key="k" :label="s.label" :value="k" />
        </el-select>
        <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="開始日期" end-placeholder="結束日期" style="width: 260px" @change="load(1)" />
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <div style="flex: 1" />
        <el-button type="primary" icon="Plus" @click="$router.push('/transfers/new')">新增調撥單</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border @row-dblclick="(r) => $router.push(`/transfers/${r.id}`)">
        <el-table-column prop="order_no" label="單號" width="170">
          <template #default="{ row }"><router-link :to="`/transfers/${row.id}`">{{ row.order_no }}</router-link></template>
        </el-table-column>
        <el-table-column prop="order_date" label="日期" width="110" />
        <el-table-column label="調撥方向" width="160">
          <template #default="{ row }">{{ row.from_name }} <el-icon style="vertical-align: -2px"><Right /></el-icon> {{ row.to_name }}</template>
        </el-table-column>
        <el-table-column prop="item_count" label="品項" width="70" align="right" />
        <el-table-column prop="total_qty" label="總數量" width="90" align="right" />
        <el-table-column label="狀態" width="90">
          <template #default="{ row }"><el-tag :type="STATUS[row.status].type">{{ STATUS[row.status].label }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="created_by" label="建立者" width="100" />
        <el-table-column prop="note" label="備註" min-width="140" show-overflow-tooltip />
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
import { STATUS } from '../utils/format';
import { useWarehouses } from '../stores/warehouses';

const wh = useWarehouses();
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const filter = reactive({ q: '', warehouse_id: null, status: '', range: null });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get('/transfers', {
      params: {
        q: filter.q, warehouse_id: filter.warehouse_id, status: filter.status,
        from: filter.range?.[0], to: filter.range?.[1], page: page.value, pageSize: pageSize.value,
      },
    });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

onMounted(() => { load(); wh.load(); });
onReturn(() => load());
</script>
