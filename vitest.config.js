import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    fileParallelism: false,
    include: ['**/*.spec.ts'],
    environment: 'node',
    setupFiles: ['./test/setup.ts'],
    testTimeout: 0,
  },
});
//# sourceMappingURL=vitest.config.js.map
