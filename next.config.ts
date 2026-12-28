import { resolve } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // Pin Turbopack to this app directory so a parent workspace lockfile
  // (../package-lock.json) is not mistaken for the project root.
  turbopack: {
    root: resolve(__dirname),
  },
};

export default nextConfig;
