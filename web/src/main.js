import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import zhTw from 'element-plus/es/locale/lang/zh-tw';
import * as Icons from '@element-plus/icons-vue';
import 'element-plus/dist/index.css';
import './style.css';
import { applyTheme } from './theme';
import App from './App.vue';
import router from './router';

applyTheme();
const app = createApp(App);
for (const [name, comp] of Object.entries(Icons)) app.component(name, comp);
app.use(createPinia());
app.use(router);
app.use(ElementPlus, { locale: zhTw });
app.mount('#app');
