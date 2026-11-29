/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LUMOAUTH_URL?: string;
  readonly VITE_LUMOAUTH_ORG_ID?: string;
  readonly VITE_LUMOAUTH_CLIENT_ID?: string;
  readonly VITE_DOCUMENT_SERVICE_URL?: string;
  readonly VITE_CREW_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
