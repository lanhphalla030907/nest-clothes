import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: [
      'test/delivery.integration.test.ts',
      'test/push-worker.integration.test.ts',
      'test/delivery-cod.integration.test.ts',
      'test/admin-cod-reconciliation.integration.test.ts',
      'test/cod-reconciliation.repository.integration.test.ts',
      'test/cod-reconciliation.cross-process.integration.test.ts',
    ],
    setupFiles: ['./test/support/test-db-env.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
