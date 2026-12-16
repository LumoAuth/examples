// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  // Only server code can read these values. Nuxt fills them from the
  // environment: NUXT_LUMOAUTH_ORG_ID sets lumoauth.orgId, and so on.
  runtimeConfig: {
    lumoauth: {
      url: 'https://app.lumoauth.dev',
      orgId: '',
      clientId: '',
      clientSecret: '',
    },
    sessionPassword: '',
    appUrl: 'http://localhost:3000',
  },
  typescript: { strict: true },
})
