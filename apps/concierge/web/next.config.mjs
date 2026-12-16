/** @type {import('next').NextConfig} */
export default {
  turbopack: { root: import.meta.dirname },
  // Next.js would otherwise write an AGENTS.md into this folder.
  agentRules: false,
  experimental: { agentUpgrade: false },
};
