import { defineConfig } from 'vitest/config'
import { apiContractAliases } from '../../tools/api-contract-aliases'
export default defineConfig({
  resolve: { alias: apiContractAliases },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], clearMocks: true },
})
