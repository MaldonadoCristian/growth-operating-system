import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.spec.ts'], fileParallelism: false, testTimeout: 20_000, hookTimeout: 60_000 },
});
