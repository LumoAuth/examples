// This project sits in a folder of the examples repository, which has its own
// lock file. The root tells Next.js to resolve packages from this folder.
/** @type {import('next').NextConfig} */
export default {
  turbopack: { root: import.meta.dirname },
};
