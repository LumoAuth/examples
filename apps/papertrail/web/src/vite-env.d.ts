/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly LUMOAUTH_URL: string;
  readonly LUMOAUTH_ORG_ID: string;
  readonly LUMOAUTH_CLIENT_ID: string;
  readonly API_URL: string;
  readonly API_AUDIENCE: string;
  readonly DEMO_EMAILS: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
