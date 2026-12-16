// `next dev` serves its scripts only to its own host. Name the public address too.
const publicUrl = (process.env.WIKI_PUBLIC_URL || '').trim();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: publicUrl ? [new URL(publicUrl).hostname] : [],
};

export default nextConfig;
