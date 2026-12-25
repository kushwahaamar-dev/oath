import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  devIndicators: false,
  experimental: { agentUpgrade: false },
  redirects: async () => [
    { source: "/chat", destination: "/", permanent: true },
    { source: "/dashboard", destination: "/", permanent: true },
  ],
};

export default config;
