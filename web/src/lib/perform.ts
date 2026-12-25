import {
  createOathFetch,
  OathClient,
  openConnection,
  readSettlement,
} from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { type Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

import type { Attempt } from "./attempts";
import type { Challenge } from "./challenge-type";
import type { MoveId } from "./move-list";
import { buildMove } from "./moves";
import { type Failure, MoveFailed, readBack, runMove } from "./run-move";
import type { SpaceWeather } from "./weather";

export interface Props {
  challenge: Challenge;
  rpcUrl: string;
  /** Null when the site has no fee payer. */
  feePayer: string | null;
}

export type Outcome =
  | { kind: "attempt"; attempt: Attempt }
  | {
      kind: "report";
      report: SpaceWeather;
      attempt: Attempt | null;
      signature: string;
    }
  | { kind: "shop-failed"; status: number };

/** Names for the addresses a result can mention. */
export function namesFor(c: Challenge): Record<string, string> {
  const mint = new PublicKey(c.mint);
  const token = (owner: string) =>
    getAssociatedTokenAddressSync(mint, new PublicKey(owner), true).toBase58();
  return {
    [c.shop]: "the shop",
    [token(c.shop)]: "the shop",
    [c.thief]: "a wallet nobody listed",
    [token(c.thief)]: "a wallet nobody listed",
  };
}

const sponsorUrl = "/api/sponsor";

/** Runs one of the page's moves in this browser with the agent's published key. */
export async function perform(id: MoveId, props: Props): Promise<Outcome> {
  const { challenge } = props;
  const connection = openConnection(props.rpcUrl);
  const client = new OathClient({ connection });
  const agent = Keypair.fromSecretKey(bs58.decode(challenge.agentSecretKey));
  const names = namesFor(challenge);

  if (id === "buy") return buy(props, connection, client, agent, names);

  if (!props.feePayer)
    throw new MoveFailed({ kind: "fee-payer-empty", feePayer: "" });
  const attempt = await runMove(
    {
      connection,
      feePayer: props.feePayer,
      names,
      sponsor: (transaction) =>
        fetch(sponsorUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ transaction }),
        }),
    },
    await buildMove(id, client, challenge, agent),
  );
  return { kind: "attempt", attempt };
}

/** The SDK refuses before sending when the oath cannot pay. That is an answer, not an outage. */
function notSent(error: unknown): Failure {
  const refused =
    error instanceof Error && !(error instanceof TypeError) && error.message;
  return refused && !/fetch|network|timed? ?out/i.test(refused)
    ? { kind: "not-sent", message: refused }
    : { kind: "unreachable" };
}

async function buy(
  props: Props,
  connection: Connection,
  client: OathClient,
  agent: Keypair,
  names: Record<string, string>,
): Promise<Outcome> {
  const pay = createOathFetch({
    client,
    agent,
    oath: new PublicKey(props.challenge.oath),
  });
  const response = await pay("/api/shop/space-weather", {
    headers: { accept: "application/json" },
  }).catch((error: unknown) => {
    throw new MoveFailed(notSent(error));
  });
  const settlement = readSettlement(response);
  if (!response.ok || !settlement?.success) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      feePayer?: string;
    };
    if (body.error === "rate-limited") {
      throw new MoveFailed({
        kind: "rate-limited",
        seconds: Number(response.headers.get("retry-after") ?? 30),
      });
    }
    return { kind: "shop-failed", status: response.status };
  }
  const report = (await response.json()) as SpaceWeather;
  return {
    kind: "report",
    report,
    signature: settlement.transaction,
    attempt: await readBack(connection, settlement.transaction, names),
  };
}
