<template>
  <div class="page">
    <div class="card" style="max-width: 820px">
      <div class="toolbar">
        <div class="muted">admin 可使用全部功能並管理帳號；user 可使用所有進銷存功能，但不能管理帳號與查看操作紀錄。</div>
        <div style="flex: 1" />
        <el-button type="primary" icon="Plus" @click="openCreate">新增帳號</el-button>
      </div>
      <el-table :data="rows" border>
        <el-table-column prop="username" label="帳號" min-width="140">
          <template #default="{ row }">{{ row.username }} <el-tag v-if="row.id === auth.user?.id" size="small">我</el-tag></template>
        </el-table-column>
        <el-table-column label="角色" width="150">
          <template #default="{ row }">
            <el-select v-model="row.role" size="small" @change="update(row)">
              <el-option label="admin（管理員）" value="admin" />
              <el-option label="user（使用者）" value="user" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="啟用" width="90">
          <template #default="{ row }"><el-switch v-model="row.active" :active-value="1" :inactive-value="0" @change="update(row)" /></template>
        </el-table-column>
        <el-table-column prop="created_at" label="建立時間" width="170" />
        <el-table-column label="操作" width="110">
          <template #default="{ row }"><el-button link type="primary" @click="resetPassword(row)">重設密碼</el-button></template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="create.show" title="新增帳號" width="420px">
      <el-form label-width="70px" @submit.prevent>
        <el-form-item label="帳號" required><el-input v-model="create.username" /></el-form-item>
        <el-form-item label="密碼" required><el-input v-model="create.password" type="password" show-password placeholder="至少 6 個字元" /></el-form-item>
        <el-form-item label="角色">
          <el-radio-group v-model="create.role">
            <el-radio value="user">user</el-radio>
            <el-radio value="admin">admin</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="create.show = false">取消</el-button>
        <el-button type="primary" @click="save">建立</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { onReturn } from '../utils/keepAlive';
import api from '../api';
import { useAuth } from '../stores/auth';

const auth = useAuth();
const rows = ref([]);
const create = reactive({ show: false, username: '', password: '', role: 'user' });

const load = async () => { rows.value = await api.get('/users'); };

function openCreate() { Object.assign(create, { show: true, username: '', password: '', role: 'user' }); }

async function save() {
  await api.post('/users', create);
  ElMessage.success('帳號已建立');
  create.show = false;
  load();
}

async function update(row) {
  try {
    await api.put(`/users/${row.id}`, { role: row.role, active: row.active });
    ElMessage.success('已更新');
  } finally {
    load();
  }
}

async function resetPassword(row) {
  const { value } = await ElMessageBox.prompt(`輸入「${row.username}」的新密碼（至少 6 個字元）`, '重設密碼', {
    inputType: 'password', inputValidator: (v) => (v?.length >= 6 || '密碼至少 6 個字元'),
  });
  await api.post(`/users/${row.id}/reset-password`, { password: value });
  ElMessage.success('密碼已重設');
}

onMounted(load);
onReturn(load);
</script>
