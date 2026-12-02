import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

const API = process.env.VITE_API_PROXY ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: { port: 5173, proxy: { '/api': { target: API, changeOrigin: true } } },
  // No manualChunks: three.js and react-pdf are only reached through lazy imports, so Vite splits them out and
  // loads each on the page that renders it. Forcing named vendor chunks made every page preload both.
  build: { chunkSizeWarningLimit: 1600 },
})
