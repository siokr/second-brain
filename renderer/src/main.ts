import { createApp } from 'vue'
import App from './App.vue'
import './styles/base.css'
/*
 * 主题要在挂载**之前**应用（#3）：useTheme 在被 import 的瞬间就把
 * 上次选的颜色写进 documentElement，这样首帧就是对的，不会先闪一下默认金色。
 */
import './composables/useTheme'

createApp(App).mount('#app')
