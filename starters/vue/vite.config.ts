import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  // The application in LumoAuth allows this one address, so both servers use it.
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
});
