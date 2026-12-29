import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Vite 8 / Rolldown uses ordered groups for manualChunks. Claim the shared
// dependencies before the renderer and the lazily loaded dashboard.
const manualChunks = [
  { name: 'react-vendor', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 3 },
  { name: 'three-core', test: /three\.core\.js$/, priority: 2 },
  { name: 'three', test: /three\.module\.js$/, priority: 1 },
  { name: 'recharts', test: /[\\/]node_modules[\\/]recharts[\\/]/ },
]

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { fs: { strict: true, allow: ['.'] } },
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    rolldownOptions: {
      output: {
        codeSplitting: { groups: manualChunks },
      },
    },
  },
  test: { environment: 'node', include: ['src/tests/**/*.test.ts'] },
})
