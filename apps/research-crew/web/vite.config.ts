import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  envDir: '..',
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.WEB_PORT || 5173),
    // The redirect URI names this port, so another port would break the sign-in.
    strictPort: true,
  },
});
