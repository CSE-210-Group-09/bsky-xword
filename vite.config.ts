import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
  base: '/',
  plugins: [react()],
  server: {
    // Real OAuth in development needs an IP origin (ADR 0011); the mock mode used
    // by the Playwright tests keeps localhost.
    host: env.VITE_AUTH_MODE === 'mock' ? 'localhost' : '127.0.0.1',
    port: 3000,
    open: false,
    strictPort: true,
    proxy: { '/api': `http://localhost:${env.PORT || 3001}` },
  }
};
});
