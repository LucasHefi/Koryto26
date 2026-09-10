import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // The static app is mounted below an Apache subpath (for example /game).
  // Relative URLs keep the same dist deployable at root and below a prefix.
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          dexie: ['dexie'],
        },
      },
    },
  },
})
