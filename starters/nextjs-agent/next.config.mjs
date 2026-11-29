/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Resolve dependencies from this starter folder when running inside a monorepo.
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
