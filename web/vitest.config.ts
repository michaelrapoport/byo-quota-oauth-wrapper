import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const webModules = path.resolve(import.meta.dirname, 'node_modules');
const repoRoot = path.resolve(import.meta.dirname, '..');

export default defineConfig({
  root: repoRoot,
  plugins: [react()],
  resolve: {
    alias: {
      vitest: path.join(webModules, 'vitest'),
      react: path.join(webModules, 'react'),
      'react-dom': path.join(webModules, 'react-dom'),
      '@testing-library/react': path.join(webModules, '@testing-library/react'),
      '@testing-library/user-event': path.join(webModules, '@testing-library/user-event'),
      '@testing-library/jest-dom': path.join(webModules, '@testing-library/jest-dom'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: [path.resolve(import.meta.dirname, 'vitest.setup.ts')],
    include: ['tests/web/**/*.test.tsx'],
  },
});
