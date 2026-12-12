import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/piano-practice/',
  build: { target: 'es2020' },
  // Some tests sweep hundreds of generated exercises; CI machines are ~3x slower than a laptop.
  test: { testTimeout: 20000 },
});
