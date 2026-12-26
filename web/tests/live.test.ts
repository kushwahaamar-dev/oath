import { afterEach, describe, expect, it, vi } from "vitest";

import { orLastCopy } from "../src/lib/live";

describe("the page everyone shares", () => {
  afterEach(() => vi.unstubAllEnvs());
  const outage = () => Promise.reject(new Error("429"));

  it("hands an outage on once there is a good copy to keep, and not before", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(orLastCopy(outage())).rejects.toThrow("429");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(await orLastCopy(outage())).toBeNull();
    vi.unstubAllEnvs();
    expect(await orLastCopy(outage())).toBeNull();
  });
});
