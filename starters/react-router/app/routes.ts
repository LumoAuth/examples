import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("profile", "routes/profile.tsx"),
  route("editor", "routes/editor.tsx"),
  route("auth/login", "routes/login.ts"),
  route("auth/callback", "routes/callback.ts"),
  route("auth/logout", "routes/logout.ts"),
] satisfies RouteConfig;
