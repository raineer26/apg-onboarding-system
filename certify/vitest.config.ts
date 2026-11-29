import { defineConfig } from 'vitest/config';

// Certify's tests draw real certificate PDFs, which takes a few seconds each on a slower office PC; the default
// 5-second limit made them fail at random there.
export default defineConfig({
  test: {
    testTimeout: 20_000,
  },
});
