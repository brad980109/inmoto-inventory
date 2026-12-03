<template>
  <el-dialog v-model="show" :title="form.id ? '編輯商品' : '新增商品'" width="680px" top="6vh">
    <el-form :model="form" label-width="96px" @submit.prevent>
      <el-row :gutter="16">
        <el-col :span="16">
          <el-form-item label="內部料號" required><el-input v-model="form.internal_sku" placeholder="公司內部編號，不可重複" /></el-form-item>
          <el-form-item label="廠商料號"><el-input v-model="form.supplier_sku" placeholder="供應商的料號" /></el-form-item>
          <el-form-item label="品名" required><el-input v-model="form.name" /></el-form-item>
        </el-col>
        <el-col :span="8">
          <el-upload class="img-upload" :show-file-list="false" accept="image/jpeg,image/png,image/webp" :http-request="uploadImage">
            <img v-if="form.image_path" :src="form.image_path" class="img-preview" />
            <div v-else class="img-placeholder"><el-icon size="28"><Plus /></el-icon><div>上傳圖片</div></div>
          </el-upload>
          <div class="muted" style="text-align: center">
            JPG / PNG / WEBP，5MB 以內
            <el-button v-if="form.image_path" link type="danger" size="small" @click="form.image_path = null">移除</el-button>
          </div>
        </el-col>
      </el-row>
      <el-row :gutter="16">
        <el-col :span="12">
          <el-form-item label="分類">
            <el-select v-model="form.category_id" clearable filterable placeholder="選擇分類" style="width: 100%">
              <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="12">
          <el-form-item label="主要供應商">
            <el-select v-model="form.supplier_id" clearable filterable placeholder="選擇供應商" style="width: 100%">
              <el-option v-for="s in suppliers" :key="s.id" :label="s.name" :value="s.id" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="12"><el-form-item label="品牌"><el-input v-model="form.brand" /></el-form-item></el-col>
        <el-col :span="12"><el-form-item label="單位"><el-input v-model="form.unit" placeholder="個、箱…" /></el-form-item></el-col>
      </el-row>
      <el-divider v-if="auth.isAdmin" content-position="left">成本</el-divider>
      <el-row v-if="auth.isAdmin" :gutter="16">
        <el-col v-for="f in COST_FIELDS" :key="f.key" :span="12">
          <el-form-item :label="f.label">
            <el-input-number v-model="form[f.key]" :min="0" :precision="2" :controls="false" style="width: 100%" />
            <div v-if="f.hint" class="muted">{{ f.hint }}</div>
          </el-form-item>
        </el-col>
      </el-row>
      <el-divider content-position="left">售價</el-divider>
      <el-row :gutter="16">
        <el-col v-for="f in SALE_FIELDS" :key="f.key" :span="8">
          <el-form-item :label="f.label" label-width="70px">
            <el-input-number v-model="form[f.key]" :min="0" :precision="2" :controls="false" style="width: 100%" />
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item label="備註"><el-input v-model="form.note" type="textarea" :rows="2" /></el-form-item>
      <el-form-item label="狀態"><el-switch v-model="form.active" active-text="啟用" inactive-text="停用" /></el-form-item>
      <el-alert v-if="!form.id" type="info" :closable="false" show-icon
        title="新商品在各倉庫存都是 0。期初庫存請到「庫存異動與盤點」選倉庫做盤點調整，或透過進貨單入庫。" />
    </el-form>
    <template #footer>
      <el-button @click="show = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">儲存</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import { COST_FIELDS, SALE_FIELDS } from '../utils/format';
import { useAuth } from '../stores/auth';

const auth = useAuth();

const emit = defineEmits(['saved']);

const empty = () => ({
  id: null, internal_sku: '', supplier_sku: '', name: '', brand: '', category_id: null, supplier_id: null, unit: '',
  cost_price: 0, std_cost: 0, last_cost: 0, avg_cost: 0, sale_price: 0, list_price: 0, wholesale_price: 0,
  image_path: null, note: '', active: true,
});

const show = ref(false);
const saving = ref(false);
const form = ref(empty());
const categories = ref([]);
const suppliers = ref([]);
let optionsLoaded = false;

async function open(row) {
  form.value = row ? { ...empty(), ...row, active: !!row.active } : empty();
  show.value = true;
  if (!optionsLoaded) {
    [categories.value, suppliers.value] = await Promise.all([api.get('/categories'), api.get('/suppliers', { params: { active: 1 } })]);
    optionsLoaded = true;
  }
}

async function uploadImage({ file }) {
  const fd = new FormData();
  fd.append('file', file);
  const res = await api.post('/upload', fd);
  form.value.image_path = res.path;
}

async function save() {
  saving.value = true;
  try {
    let id = form.value.id;
    if (id) await api.put(`/products/${id}`, form.value);
    else id = (await api.post('/products', form.value)).id;
    ElMessage.success('已儲存');
    show.value = false;
    emit('saved', id);
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.img-upload :deep(.el-upload) { width: 100%; border: 1px dashed #C9C9C9; border-radius: 10px; cursor: pointer; overflow: hidden; }
.img-upload :deep(.el-upload:hover) { border-color: var(--ink); }
.img-preview { width: 100%; height: 150px; object-fit: contain; display: block; background: #f7f8fa; }
.img-placeholder { height: 150px; width: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #6B7280; gap: 6px; }
</style>
