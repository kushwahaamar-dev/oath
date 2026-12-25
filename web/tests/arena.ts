import { usdc } from "@oath-protocol/sdk";
import { Keypair } from "@solana/web3.js";

import { World } from "../../tests/program/world";
import type { Challenge } from "../src/lib/challenge-type";

/** The public challenge, rebuilt on a private chain: the same terms the seed script sets. */
export async function arena() {
  const w = await World.start();
  const sponsor = w.wallet(5);
  const oath = await w.createOath({
    recipients: [w.shop],
    spendCap: usdc(1_000_000),
    perTxCap: usdc("0.50"),
  });
  await w.give(w.user.publicKey, usdc(10_000));
  await w.fund(oath, usdc(10_000));
  const purse = (await w.client.fetchPurse(w.user.publicKey, oath))!;
  const challenge: Challenge = {
    programId: w.client.programId.toBase58(),
    owner: w.user.publicKey.toBase58(),
    shop: w.shop.toBase58(),
    mint: w.usd.toBase58(),
    circleUsdc: [],
    agent: w.agent.publicKey.toBase58(),
    agentSecretKey: "",
    oath: oath.toBase58(),
    oathId: "1",
    purse: purse.address.toBase58(),
    thief: w.thief.toBase58(),
  };
  return { w, sponsor, challenge, oath, stranger: Keypair.generate() };
}
