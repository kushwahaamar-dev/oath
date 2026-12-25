import { Keypair } from "@solana/web3.js";
import {
  deriveDelegationLinkPda,
  deriveOathPdas,
} from "@oath-protocol/sdk";
import { describe, expect, it } from "vitest";

import { runCli } from "../src/index.js";

describe("@oath-protocol/cli", () => {
  it("prints help text", async () => {
    const res = await runCli(["--help"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("oath inspect");
  });

  it("lists built-in Oath templates as JSON", async () => {
    const res = await runCli(["templates", "--json"]);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as Array<{ id: string }>;
    expect(parsed.some((t) => t.id === "defi-swap-guard")).toBe(true);
  });

  it("computes deterministic Merkle root and verified proof", async () => {
    const res = await runCli([
      "merkle",
      "--domains",
      "api.jup.ag,x402.oath.fi,places.googleapis.com",
      "--prove",
      "api.jup.ag",
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      rootHex: string;
      verified: boolean;
      proofHex: string[];
    };
    expect(parsed.rootHex).toHaveLength(64);
    expect(parsed.verified).toBe(true);
    expect(parsed.proofHex.length).toBeGreaterThan(0);
  });

  it("derives deterministic Oath, StakeVault, and DelegationLink PDAs", async () => {
    const userPk = Keypair.generate().publicKey;
    const agentPk = Keypair.generate().publicKey;
    const user = userPk.toBase58();
    const agent = agentPk.toBase58();
    const res = await runCli([
      "pda",
      "--user",
      user,
      "--agent",
      agent,
      "--id",
      "7",
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      oathPda: string;
      stakeVaultPda: string;
      delegationLinkPda: string;
    };
    const { oath, vault } = deriveOathPdas(userPk, agentPk, 7n);
    const [link] = deriveDelegationLinkPda(oath);
    expect(parsed.oathPda).toBe(oath.toBase58());
    expect(parsed.stakeVaultPda).toBe(vault.toBase58());
    expect(parsed.delegationLinkPda).toBe(link.toBase58());
  });

  it("rejects a non-numeric --limit", async () => {
    const res = await runCli(["list", "--limit", "abc"]);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("--limit");
  });
});
