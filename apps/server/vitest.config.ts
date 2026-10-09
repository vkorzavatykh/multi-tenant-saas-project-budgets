import { defineConfig } from 'vitest/config';

// Decorator metadata for NestJS comes from tsconfig.json (`emitDecoratorMetadata`), which Vite's
// TypeScript transform reads.
export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['src/**/*.integration.test.ts'],
        },
      },
    ],
  },
});
