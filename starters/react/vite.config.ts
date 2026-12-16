import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The application in LumoAuth allows this one address, so both servers use it.
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
});
