/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // HTTP tests start a real server; under parallel load (Windows, cold transforms) the first test
    // of a file can exceed vitest's 5 s default, which showed up as random failures.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
