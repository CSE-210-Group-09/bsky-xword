import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // Components log in through the mock (hooks/useAuth.ts); useAuth's own tests inject fakes.
    env: { VITE_AUTH_MODE: 'mock' },
    environment: 'jsdom',
    clearMocks: true,
    restoreMocks: true,
  },
});
