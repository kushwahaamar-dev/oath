import type { NextConfig } from "next";

const rpc = new URL(
  process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com",
);
const dev = process.env.NODE_ENV === "development";

// Next writes its start-up scripts into the page, so inline scripts stay allowed.
const contentPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  `connect-src 'self' ${rpc.origin}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const config: NextConfig = {
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "content-security-policy", value: contentPolicy },
        { key: "x-content-type-options", value: "nosniff" },
        { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
        {
          key: "permissions-policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
      ],
    },
  ],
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
