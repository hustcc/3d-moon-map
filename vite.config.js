import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      // L7 3.0-rc.1 npm 包不含 draw 组件，临时指向 v3 分支构建产物，正式版发布后换回 npm 依赖
      '@antv/l7': fileURLToPath(new URL('./src/vendor/l7/index.js', import.meta.url)),
    },
  },
});
