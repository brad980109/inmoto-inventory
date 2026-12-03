<template>
  <div class="login">
    <div class="box">
      <div class="brand">
        <img src="/brand/inmoto-mark.png" alt="INMOTO" class="logo" />
        <div class="brand-name">伊摩多</div>
        <div class="brand-sub">INMOTO</div>
      </div>
      <form class="form" @submit.prevent="submit">
        <el-input v-model="form.username" size="large" placeholder="帳號" prefix-icon="User" autofocus />
        <el-input v-model="form.password" size="large" type="password" placeholder="密碼" prefix-icon="Lock" show-password />
        <el-button type="primary" size="large" native-type="submit" :loading="loading" class="submit">登入</el-button>
      </form>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuth } from '../stores/auth';

const auth = useAuth();
const router = useRouter();
const form = reactive({ username: '', password: '' });
const loading = ref(false);

async function submit() {
  if (!form.username || !form.password) return;
  loading.value = true;
  try {
    await auth.login(form.username, form.password);
    router.push('/');
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; background: #fff; }
.box { width: 100%; max-width: 340px; }
.brand { display: flex; flex-direction: column; align-items: center; margin-bottom: 32px; }
.logo { width: 88px; height: 88px; object-fit: contain; }
.brand-name { margin-top: 16px; font-size: 22px; font-weight: 700; color: var(--ink); letter-spacing: 8px; padding-left: 8px; }
.brand-sub { margin-top: 6px; font-size: 11px; font-weight: 700; color: var(--brand); letter-spacing: 6px; padding-left: 6px; }
.form { display: flex; flex-direction: column; gap: 12px; }
.form :deep(.el-input__wrapper.is-focus) { box-shadow: 0 0 0 1px var(--brand) inset !important; }
.submit { margin-top: 8px; height: 46px; font-size: 15px; letter-spacing: 6px; }
</style>
