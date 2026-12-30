import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: {
    decorator: {
      legacy: true,
      emitDecoratorMetadata: true,
    },
  },
  test: {
    setupFiles: ['./test/setup.ts'],
    // Интеграционные сценарии с архивами и фоновыми заданиями могут занимать больше стандартных 5 с.
    testTimeout: 20_000,
  },
});
