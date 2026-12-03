<template>
  <div class="page">
    <div class="card" style="max-width: 640px">
      <div class="toolbar">
        <el-input v-model="newName" placeholder="新分類名稱" style="width: 240px" @keyup.enter="add" />
        <el-button type="primary" icon="Plus" @click="add">新增</el-button>
      </div>
      <el-table :data="rows" border>
        <el-table-column label="分類名稱">
          <template #default="{ row }">
            <el-input v-if="editingId === row.id" v-model="editName" size="small" @keyup.enter="saveEdit(row)" />
            <span v-else>{{ row.name }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="product_count" label="商品數" width="90" align="right" />
        <el-table-column label="操作" width="160">
          <template #default="{ row }">
            <template v-if="editingId === row.id">
              <el-button link type="primary" @click="saveEdit(row)">儲存</el-button>
              <el-button link @click="editingId = null">取消</el-button>
            </template>
            <template v-else>
              <el-button link type="primary" @click="startEdit(row)">改名</el-button>
              <el-button link type="danger" @click="remove(row)">刪除</el-button>
            </template>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn } from '../utils/keepAlive';
import api from '../api';

const rows = ref([]);
const newName = ref('');
const editingId = ref(null);
const editName = ref('');

const load = async () => { rows.value = await api.get('/categories'); };

async function add() {
  if (!newName.value.trim()) return;
  await api.post('/categories', { name: newName.value });
  newName.value = '';
  ElMessage.success('已新增');
  load();
}

function startEdit(row) { editingId.value = row.id; editName.value = row.name; }

async function saveEdit(row) {
  await api.put(`/categories/${row.id}`, { name: editName.value });
  editingId.value = null;
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(`確定刪除分類「${row.name}」？`, '刪除分類', { type: 'warning' });
  await api.delete(`/categories/${row.id}`);
  ElMessage.success('已刪除');
  load();
}

onMounted(load);
onReturn(load);
</script>
