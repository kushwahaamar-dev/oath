import { defineConfig } from "@playwright/test";

const rpc = "http://127.0.0.1:42014";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://localhost:42013",
    // Set CHROMIUM_PATH to use a browser that is already on the machine.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  // E2E_REUSE=1: the chain and the site are already running, started the same way.
  webServer: process.env.E2E_REUSE
    ? []
    : [
        {
          command: "sh e2e/chain.sh",
          url: `${rpc}/health`,
          timeout: 90_000,
          reuseExistingServer: false,
        },
        {
          command:
            "npx tsx e2e/prepare.ts && SPONSOR_SECRET_KEY=$(cat e2e/.run/sponsor.json) NEXT_PUBLIC_RPC_URL=" +
            `${rpc} npx next dev -p 42013`,
          url: "http://localhost:42013/api/sponsor",
          timeout: 180_000,
          reuseExistingServer: false,
        },
      ],
});
