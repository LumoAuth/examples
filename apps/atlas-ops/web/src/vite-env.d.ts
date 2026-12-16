/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LUMOAUTH_DOMAIN?: string;
  readonly VITE_LUMOAUTH_ORG_ID?: string;
  readonly VITE_LUMOAUTH_CLIENT_ID?: string;
  readonly VITE_REMEDIATION_API_URL?: string;
  readonly VITE_REMEDIATION_RESOURCE_URI?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
