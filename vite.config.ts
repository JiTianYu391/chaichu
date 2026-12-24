/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径：可部署在任意子路径（如 GitHub Pages 的 /仓库名/）
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('rapier') ? 'rapier' : id.includes('node_modules/three') ? 'three' : undefined) } },
  },
  test: { environment: 'node', testTimeout: 240000, hookTimeout: 30000, include: ['tests/**/*.test.ts'] },
});
