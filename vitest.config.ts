import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: { DATABASE_URL: 'file:./test.db' },
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
