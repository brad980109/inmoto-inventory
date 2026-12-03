<template>
  <div class="page">
    <div class="card" style="max-width: 820px">
      <div class="toolbar">
        <div class="muted">admin 可使用全部功能；user 可使用進銷存功能，但看不到成本、帳款、報表，也不能管理帳號。</div>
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
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button link type="primary" @click="resetPassword(row)">重設密碼</el-button>
            <el-button v-if="row.id !== auth.user?.id" link type="danger" @click="removeUser(row)">刪除</el-button>
          </template>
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

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function removeUser(row) {
  await ElMessageBox.confirm(
    `刪除後「${esc(row.username)}」就不能再登入，也會從帳號清單移除。<br>過去開的單據、操作紀錄、AI 對話紀錄都會保留。<br>這個帳號名稱之後可以再給新的人使用。<br><br>只是暫時不讓他用的話，把「啟用」關掉就好。`,
    '刪除帳號', { type: 'warning', confirmButtonText: '刪除', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger', dangerouslyUseHTMLString: true },
  );
  await api.delete(`/users/${row.id}`);
  ElMessage.success('帳號已刪除');
  load();
}

onMounted(load);
onReturn(load);
</script>
