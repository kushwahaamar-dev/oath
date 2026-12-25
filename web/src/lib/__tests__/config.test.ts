import { afterEach, describe, expect, it, vi } from "vitest";

const KEYS = [
  "NEXT_PUBLIC_SOLANA_CLUSTER",
  "NEXT_PUBLIC_SOLANA_RPC_URL",
  "NEXT_PUBLIC_OATH_PROGRAM_ID",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "ELEVENLABS_API_KEY",
];

describe("config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("provides defaults and disables features when env is empty", async () => {
    for (const k of KEYS) vi.stubEnv(k, "");
    vi.resetModules();
    const mod = await import("@/lib/config");
    expect(mod.env.NEXT_PUBLIC_SOLANA_CLUSTER).toBe("devnet");
    expect(mod.env.NEXT_PUBLIC_SOLANA_RPC_URL).toBe(
      "https://api.devnet.solana.com",
    );
    expect(mod.env.NEXT_PUBLIC_OATH_PROGRAM_ID).toBe(
      "2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy",
    );
    expect(mod.env.GEMINI_MODEL).toBe("gemini-2.5-flash");
    expect(mod.features.gemini).toBe(false);
    expect(mod.features.elevenLabs).toBe(false);
  });

  it("treats placeholder keys as absent", async () => {
    vi.stubEnv("GEMINI_API_KEY", "REPLACE_ME");
    vi.stubEnv("ELEVENLABS_API_KEY", "real-key");
    vi.resetModules();
    const mod = await import("@/lib/config");
    expect(mod.features.gemini).toBe(false);
    expect(mod.features.elevenLabs).toBe(true);
  });
});
