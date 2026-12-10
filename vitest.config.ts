import { defineConfig } from 'vitest/config'

// Only the toolkit's own tests, and the site's: `engine/` may hold a Python environment, whose packages bring files of any name.
export default defineConfig({
  test: { environment: 'node', include: ['main/**/*.test.ts', 'ui/**/*.test.ts', 'test/site.test.mjs'], testTimeout: 10_000 }
})
