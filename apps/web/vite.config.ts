import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { pwaPlugin } from './src/pwa/vite-plugin.js'

export default defineConfig({
  plugins: [react(), pwaPlugin()],
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  preview: { host: '127.0.0.1', port: 5175, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // 편집기와 언어 묶음은 고칠 때만 받는다. 앱 껍데기를 미리 받는 목록(assets/)에 넣지 않는다.
        chunkFileNames: (c) =>
          c.moduleIds.some((id) => /CodeEditor|@codemirror|@lezer/.test(id))
            ? 'editor/[name]-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
})
