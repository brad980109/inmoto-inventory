<template>
  <div class="page">
    <div class="card">
      <div class="toolbar">
        <el-input v-model="q" :placeholder="`搜尋${label}名稱 / 代號 / 聯絡人 / 電話 / 統編`" clearable style="width: 300px" prefix-icon="Search" @keyup.enter="load(1)" @clear="load(1)" />
        <el-button type="primary" icon="Search" @click="load(1)">查詢</el-button>
        <div style="flex: 1" />
        <el-button type="primary" icon="Plus" @click="openEdit()">新增{{ label }}</el-button>
      </div>
      <el-table :data="rows" v-loading="loading" border>
        <el-table-column prop="code" label="代號" width="120" />
        <el-table-column prop="name" :label="`${label}名稱`" min-width="160">
          <template #default="{ row }">
            {{ row.name }} <el-tag v-if="!row.active" size="small" type="info">停用</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="contact" label="聯絡人" width="110" />
        <el-table-column prop="phone" label="電話" width="140" />
        <el-table-column prop="tax_id" label="統編" width="110" />
        <el-table-column prop="address" label="地址" min-width="200" show-overflow-tooltip />
        <el-table-column prop="note" label="備註" min-width="140" show-overflow-tooltip />
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row)">編輯</el-button>
            <el-button link type="danger" @click="remove(row)">刪除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next" @current-change="load()" @size-change="load(1)" />
      </div>
    </div>

    <el-dialog v-model="edit.show" :title="`${edit.form.id ? '編輯' : '新增'}${label}`" width="520px">
      <el-form :model="edit.form" label-width="80px" @submit.prevent>
        <el-form-item label="代號"><el-input v-model="edit.form.code" placeholder="選填" /></el-form-item>
        <el-form-item label="名稱" required><el-input v-model="edit.form.name" /></el-form-item>
        <el-form-item label="聯絡人"><el-input v-model="edit.form.contact" /></el-form-item>
        <el-form-item label="電話"><el-input v-model="edit.form.phone" /></el-form-item>
        <el-form-item label="統編"><el-input v-model="edit.form.tax_id" /></el-form-item>
        <el-form-item label="地址"><el-input v-model="edit.form.address" /></el-form-item>
        <el-form-item label="備註"><el-input v-model="edit.form.note" type="textarea" :rows="2" /></el-form-item>
        <el-form-item v-if="edit.form.id" label="狀態"><el-switch v-model="edit.form.active" active-text="啟用" inactive-text="停用" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="edit.show = false">取消</el-button>
        <el-button type="primary" @click="save">儲存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn } from '../utils/keepAlive';
import api from '../api';

const props = defineProps({ kind: { type: String, required: true } });
const label = computed(() => (props.kind === 'supplier' ? '供應商' : '客戶'));
const base = computed(() => (props.kind === 'supplier' ? '/suppliers' : '/customers'));

const rows = ref([]);
const q = ref('');
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const empty = () => ({ id: null, code: '', name: '', contact: '', phone: '', tax_id: '', address: '', note: '', active: true });
const edit = reactive({ show: false, form: empty() });

async function load(p) {
  if (p) page.value = p;
  loading.value = true;
  try {
    const res = await api.get(base.value, { params: { q: q.value, page: page.value, pageSize: pageSize.value } });
    rows.value = res.rows;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

function openEdit(row) {
  edit.form = row ? { ...row, active: !!row.active } : empty();
  edit.show = true;
}

async function save() {
  if (edit.form.id) await api.put(`${base.value}/${edit.form.id}`, edit.form);
  else await api.post(base.value, edit.form);
  ElMessage.success('已儲存');
  edit.show = false;
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(`確定刪除「${row.name}」？已有單據的${label.value}會改為停用。`, `刪除${label.value}`, { type: 'warning' });
  const res = await api.delete(`${base.value}/${row.id}`);
  ElMessage.success(res.deactivated ? '已有單據紀錄，已改為停用' : '已刪除');
  load();
}

onMounted(() => load());
onReturn(() => load());
</script>
