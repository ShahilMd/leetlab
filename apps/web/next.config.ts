import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript sources; compile them with the app.
  transpilePackages: ["@leetlab/sdk"],
};

export default nextConfig;
