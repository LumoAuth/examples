// The settings from .env. The name ends in .server, so React Router refuses to
// put this file into code for the browser.
const required = (name: string, minLength = 1) => {
  const value = process.env[name] ?? "";
  if (value.length < minLength) {
    throw new Error(`${name} needs at least ${minLength} character(s). Copy .env.example to .env and fill it in.`);
  }
  return value;
};
const url = (value: string) => value.replace(/\/+$/, "");

export const env = {
  baseUrl: url(process.env.LUMOAUTH_URL || "https://app.lumoauth.dev"),
  orgId: required("LUMOAUTH_ORG_ID"),
  clientId: required("LUMOAUTH_CLIENT_ID"),
  // Empty for a public (PKCE-only) client such as the Starter App.
  clientSecret: process.env.LUMOAUTH_CLIENT_SECRET || undefined,
  sessionSecret: required("SESSION_SECRET", 32),
  appUrl: url(process.env.APP_URL || "http://localhost:5173"),
};
