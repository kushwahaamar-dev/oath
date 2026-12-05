import { Keypair } from "@solana/web3.js";
import {
  deriveDelegationLinkPda,
  deriveOathPdas,
  type DelegationLinkView,
  type OathAccountView,
} from "@oath-protocol/sdk";
import { describe, expect, it } from "vitest";

import { planKeeperActions } from "../src/index.js";

function makeOath(overrides: Partial<OathAccountView> = {}): OathAccountView {
  const user = Keypair.generate().publicKey;
  const agent = Keypair.generate().publicKey;
  const { oath, oathBump, vault, vaultBump } = deriveOathPdas(user, agent, 1n);
  return {
    oathPda: oath,
    user,
    agent,
    oathId: 1n,
    purposeHash: new Uint8Array(32),
    purposeUri: "oath://keeper-test",
    spendCap: 100_000_000n,
    spent: 0n,
    perTxCap: 50_000_000n,
    stakeAmount: 50_000_000n,
    stakeVault: vault,
    allowedActionTypes: ["Payment"],
    allowedRecipients: [Keypair.generate().publicKey],
    allowedDomainsHash: new Uint8Array(32),
    expiry: 2000,
    createdAt: 1000,
    status: "Active",
    actionCount: 0,
    bump: oathBump,
    vaultBump,
    ...overrides,
  };
}

describe("@oath-protocol/keeper", () => {
  it("plans expired Active oaths and cascade revocations for inactive parents", () => {
    const activeFuture = makeOath({ expiry: 5000, status: "Active" });
    const expiredActive = makeOath({ expiry: 1500, status: "Active" });
    const revokedParent = makeOath({ expiry: 5000, status: "Revoked" });
    const activeChild = makeOath({ expiry: 4000, status: "Active" });
    const [linkPda, linkBump] = deriveDelegationLinkPda(activeChild.oathPda);

    const link: DelegationLinkView = {
      pda: linkPda,
      parentOath: revokedParent.oathPda,
      childOath: activeChild.oathPda,
      delegator: revokedParent.agent,
      subAgent: activeChild.agent,
      depth: 1,
      createdAt: 1200,
      bump: linkBump,
    };

    const plan = planKeeperActions({
      oaths: [activeFuture, expiredActive, revokedParent, activeChild],
      delegations: [link],
      nowUnixSec: 2000,
    });

    expect(plan.expiredOaths.map((o) => o.oathPda.toBase58())).toEqual([
      expiredActive.oathPda.toBase58(),
    ]);
    expect(plan.cascadeRevocations).toHaveLength(1);
    expect(plan.cascadeRevocations[0]!.child.oathPda.toBase58()).toBe(
      activeChild.oathPda.toBase58(),
    );
  });
});
