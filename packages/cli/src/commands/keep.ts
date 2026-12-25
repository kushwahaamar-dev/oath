import {
  CLAIM_WINDOW_SECS,
  type OathAccountView,
  type OathClient,
  statusAt,
} from "@oath-protocol/sdk";
import type { Keypair, TransactionInstruction } from "@solana/web3.js";

import type { Session } from "../context.js";
import { type Parsed, positive, str } from "../options.js";
import type { Result } from "../render.js";
import { sentence } from "../sentence.js";

export const KEEP_OPTIONS = {
  watch: { type: "boolean" },
  every: { type: "string" },
} as const;

export interface Chore {
  action: "return stake" | "settle sub-oath";
  oath: string;
  run: (client: OathClient, keeper: Keypair) => Promise<TransactionInstruction>;
}

/** What needs doing now: the chores anyone may do for other people's oaths. */
export function planChores(oaths: OathAccountView[], now: number): Chore[] {
  const chores: Chore[] = [];

  for (const oath of oaths) {
    if (oath.status === "Active" && now >= oath.expiry + CLAIM_WINDOW_SECS) {
      chores.push({
        action: "return stake",
        oath: oath.oathPda.toBase58(),
        run: (client, keeper) =>
          client.buildExpireOathIx({
            keeper: keeper.publicKey,
            oathPda: oath.oathPda,
            agent: oath.agent,
          }),
      });
    }
  }

  // From the bottom up, so that what a helper's helper gives back moves on too.
  const byAddress = new Map(oaths.map((o) => [String(o.oathPda), o]));
  const unspent = new Map(oaths.map((o) => [o, o.spendCap - o.spent]));
  const parentOf = (oath: OathAccountView) => byAddress.get(`${oath.parent}`);
  const rootIsLive = (oath: OathAccountView): boolean => {
    if (!oath.parent) return statusAt(oath, now) === "Active";
    const parent = parentOf(oath);
    return parent !== undefined && rootIsLive(parent);
  };
  for (const child of [...oaths].sort((a, b) => b.depth - a.depth)) {
    const parent = parentOf(child);
    // Nobody can use the budget again once the root has ended.
    if (!parent || !rootIsLive(child)) continue;
    const over = [child, parent].some((o) => statusAt(o, now) !== "Active");
    const back = unspent.get(child)! - child.returned;
    if (!over || back === 0n) continue;
    unspent.set(parent, unspent.get(parent)! + back);
    chores.push({
      action: "settle sub-oath",
      oath: child.oathPda.toBase58(),
      run: (client) => client.buildSettleDelegationIx(child),
    });
  }
  return chores;
}

interface Outcome {
  action: Chore["action"];
  oath: string;
  transaction?: string;
  error?: string;
}

async function tick(session: Session, keeper: Keypair): Promise<Outcome[]> {
  const { client } = session;
  const now = session.deps.now();
  const outcomes: Outcome[] = [];
  for (const chore of planChores(await client.fetchAllOaths(), now)) {
    const { action, oath } = chore;
    try {
      const ix = await chore.run(client, keeper);
      outcomes.push({
        action,
        oath,
        transaction: await client.send([ix], [keeper]),
      });
    } catch (err) {
      outcomes.push({ action, oath, error: sentence(err, session.url) });
    }
  }
  return outcomes;
}

const line = (o: Outcome) =>
  `${o.action}: ${o.oath} ${o.transaction ? `done (${o.transaction})` : `failed (${o.error})`}`;

export async function keep(session: Session, parsed: Parsed): Promise<Result> {
  const { values } = parsed;
  const keeper = session.owner();
  if (!values.watch) {
    const outcomes = await tick(session, keeper);
    return {
      data: outcomes,
      text: outcomes.length
        ? outcomes.map(line).join("\n")
        : "Nothing to do: no stake to return and no sub-oath to settle.",
    };
  }

  const seconds = values.every ? positive(str(values.every)!, "--every") : 30;
  const { deps } = session;
  deps.err(`Watching every ${seconds} seconds. Press Ctrl-C to stop.`);
  while (!deps.signal?.aborted) {
    try {
      for (const o of await tick(session, keeper)) {
        deps.out(values.json ? JSON.stringify(o) : line(o));
      }
    } catch (err) {
      // A dropped connection should cost one round, not the whole watch.
      deps.err(
        `This round failed, trying again: ${sentence(err, session.url)}`,
      );
    }
    if (deps.signal?.aborted) break;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, seconds * 1000);
      deps.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve(undefined);
      });
    });
  }
  return { data: [], text: "Stopped watching." };
}
