import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { availableParallelism } from 'node:os'
import { apiContractAliases, apiContractRoot, frontendRoot } from '../../tools/api-contract-aliases'

const apiOrigin = process.env.LINJIAN_DEV_API_UPSTREAM ?? 'http://127.0.0.1:8080'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: apiContractAliases },
  optimizeDeps: { exclude: ['@linjian/api-contract'] },
  server: {
    host: true, port: 5173, strictPort: true,
    fs: { allow: [frontendRoot, apiContractRoot] },
    proxy: Object.fromEntries(['/api', '/healthz', '/readyz'].map(path => [path, {
      target: apiOrigin, changeOrigin: true,
    }])),
  },
  test: {
    testTimeout: 5000,
    maxWorkers: Math.min(2, availableParallelism()),
    clearMocks: true,
    projects: [
      {
        extends: true,
        test: { name: 'unit', environment: 'node', include: ['src/**/*.test.ts'] },
      },
      {
        extends: true,
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['src/**/*.test.tsx'],
          setupFiles: ['./src/test/setup.ts'],
        },
      },
    ],
  },
})
