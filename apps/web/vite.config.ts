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
        // The editor and language chunks load only for editing. They are left out of the list the app shell fetches ahead (assets/).
        chunkFileNames: (c) =>
          c.moduleIds.some((id) => /CodeEditor|@codemirror|@lezer/.test(id))
            ? 'editor/[name]-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
})
