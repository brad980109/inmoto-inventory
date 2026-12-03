import { defineStore } from 'pinia';
import api, { tokenStore } from '../api';

export const useAuth = defineStore('auth', {
  // token 放在 state 裡，登入/登出後 loggedIn 才會即時更新
  state: () => ({ user: null, token: tokenStore.get() }),
  getters: {
    isAdmin: (s) => s.user?.role === 'admin',
    loggedIn: (s) => !!s.token,
  },
  actions: {
    async login(username, password) {
      const res = await api.post('/auth/login', { username, password });
      tokenStore.set(res.token);
      this.token = res.token;
      this.user = res.user;
    },
    async fetchMe() {
      if (!this.token) return null;
      this.user = await api.get('/auth/me', { silent: true });
      return this.user;
    },
    logout() {
      tokenStore.clear();
      this.token = null;
      this.user = null;
    },
  },
});
