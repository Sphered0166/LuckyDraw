import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { lotteryApiPlugin } from './server/vite-plugin.js'

export default defineConfig({
  plugins: [react(), lotteryApiPlugin()],
  base: './',
  server: {
    port: 5273,
    host: true,
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
})
