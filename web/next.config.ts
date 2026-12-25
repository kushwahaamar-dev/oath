import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // The home page and the docs read these files at request time.
  outputFileTracingIncludes: { "/**": ["./snippets/**"] },
  agentRules: false,
  devIndicators: false,
  experimental: { agentUpgrade: false },
  redirects: async () => [
    { source: "/chat", destination: "/", permanent: true },
    { source: "/dashboard", destination: "/", permanent: true },
  ],
};

export default config;
