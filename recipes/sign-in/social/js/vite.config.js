import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The browser gets these four values and nothing else from the environment.
// None of them is a secret: a browser app has no client secret and no API key.
export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.LUMOAUTH_URL': JSON.stringify(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'),
    'import.meta.env.LUMOAUTH_ORG_ID': JSON.stringify(process.env.LUMOAUTH_ORG_ID ?? ''),
    'import.meta.env.LUMOAUTH_CLIENT_ID': JSON.stringify(process.env.LUMOAUTH_CLIENT_ID ?? ''),
    'import.meta.env.SOCIAL_PROVIDER': JSON.stringify(process.env.SOCIAL_PROVIDER ?? 'google'),
  },
});
