import path from 'node:path';
import { defineConfig } from 'vitest/config';

const serverModules = path.resolve(import.meta.dirname, 'node_modules');

export default defineConfig({
  resolve: {
    alias: {
      vitest: path.join(serverModules, 'vitest'),
      fastify: path.join(serverModules, 'fastify'),
      'google-auth-library': path.join(serverModules, 'google-auth-library'),
      '@google/genai': path.join(serverModules, '@google/genai'),
    },
  },
  test: {
    environment: 'node',
    include: ['../tests/server/**/*.test.ts'],
  },
});
