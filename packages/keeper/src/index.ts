import {
  Keypair,
  Transaction,
  type PublicKey,
} from "@solana/web3.js";
import {
  type DelegationLinkView,
  type OathAccountView,
  type OathClient,
} from "@oath-protocol/sdk";

export interface KeeperPlan {
  expiredOaths: OathAccountView[];
  cascadeRevocations: Array<{
    link: DelegationLinkView;
    parent: OathAccountView;
    child: OathAccountView;
  }>;
}

export interface KeeperTickReport {
  scannedOaths: number;
  scannedDelegations: number;
  expiredFound: number;
  cascadesFound: number;
  expiredSettled: string[];
  cascadesSettled: string[];
  errors: Array<{ pda: string; action: "expire" | "cascade"; error: string }>;
  dryRun: boolean;
}

function pubkeyHexKey(pk: PublicKey): string {
  return pk.toBuffer().toString("hex");
}

/**
 * Pure planner that identifies every expired Active oath and every Active
 * delegated sub-oath whose parent is inactive or expired.
 */
export function planKeeperActions(params: {
  oaths: OathAccountView[];
  delegations: DelegationLinkView[];
  nowUnixSec?: number;
}): KeeperPlan {
  const now = params.nowUnixSec ?? Math.floor(Date.now() / 1000);
  const byPda = new Map<string, OathAccountView>();
  const expiredOaths: OathAccountView[] = [];
  for (let i = 0; i < params.oaths.length; i++) {
    const oath = params.oaths[i]!;
    byPda.set(pubkeyHexKey(oath.oathPda), oath);
    if (oath.status === "Active" && now >= oath.expiry) {
      expiredOaths.push(oath);
    }
  }

  const cascadeRevocations: KeeperPlan["cascadeRevocations"] = [];
  for (let i = 0; i < params.delegations.length; i++) {
    const link = params.delegations[i]!;
    const parent = byPda.get(pubkeyHexKey(link.parentOath));
    const child = byPda.get(pubkeyHexKey(link.childOath));
    if (!parent || !child) continue;
    const parentActive = parent.status === "Active" && now < parent.expiry;
    if (child.status === "Active" && !parentActive) {
      cascadeRevocations.push({ link, parent, child });
    }
  }

  return { expiredOaths, cascadeRevocations };
}

/**
 * Execute one full scan + optional settlement tick against Solana.
 */
export async function runKeeperTick(params: {
  client: OathClient;
  keeper?: Keypair;
  dryRun?: boolean;
  configPda?: PublicKey | null;
}): Promise<KeeperTickReport> {
  const dryRun = params.dryRun ?? !params.keeper;
  const [oaths, delegations] = await Promise.all([
    params.client.fetchAllOaths(),
    params.client
      .fetchAllDelegationLinks()
      .catch(() => [] as DelegationLinkView[]),
  ]);

  const plan = planKeeperActions({ oaths, delegations });
  const report: KeeperTickReport = {
    scannedOaths: oaths.length,
    scannedDelegations: delegations.length,
    expiredFound: plan.expiredOaths.length,
    cascadesFound: plan.cascadeRevocations.length,
    expiredSettled: [],
    cascadesSettled: [],
    errors: [],
    dryRun,
  };

  if (dryRun || !params.keeper) {
    return report;
  }

  for (const oath of plan.expiredOaths) {
    try {
      const ix = await params.client.buildExpireOathIx({
        keeper: params.keeper.publicKey,
        oath: oath.oathPda,
        agent: oath.agent,
        vault: oath.stakeVault,
        config: params.configPda ?? null,
      });
      const tx = new Transaction().add(ix);
      const sig = await params.client.connection.sendTransaction(tx, [
        params.keeper,
      ]);
      await params.client.connection.confirmTransaction(sig, "confirmed");
      report.expiredSettled.push(sig);
    } catch (err) {
      report.errors.push({
        pda: oath.oathPda.toBase58(),
        action: "expire",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  for (const { parent, child } of plan.cascadeRevocations) {
    try {
      const ix = await params.client.buildCascadeRevokeDelegatedIx({
        caller: params.keeper.publicKey,
        parentOath: parent.oathPda,
        childOath: child.oathPda,
        subAgent: child.agent,
        childVault: child.stakeVault,
      });
      const tx = new Transaction().add(ix);
      const sig = await params.client.connection.sendTransaction(tx, [
        params.keeper,
      ]);
      await params.client.connection.confirmTransaction(sig, "confirmed");
      report.cascadesSettled.push(sig);
    } catch (err) {
      report.errors.push({
        pda: child.oathPda.toBase58(),
        action: "cascade",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return report;
}
