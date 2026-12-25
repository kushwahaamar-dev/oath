/**
 * Sets up the public challenge on a chain and writes web/src/challenge.json.
 *
 *   npx tsx scripts/seed-challenge.ts --rpc <url> --owner <keypair.json> [--out <file>]
 *
 * Running it again reuses what is there and refills the purse to $10,000.
 */
import {
  deriveOathPda,
  newOathId,
  OathClient,
  oathTerms,
  usdc,
} from "@oath-protocol/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import bs58 from "bs58";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Challenge } from "../web/src/lib/challenge-type.js";

const PURSE_DOLLARS = 10_000;
const AGENT_NAME = "oath-challenge-agent";
const CIRCLE_DEVNET_USDC = new PublicKey(
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
);
const AGENT_MIN_LAMPORTS = 0.05 * LAMPORTS_PER_SOL;

const { values } = parseArgs({
  options: {
    rpc: { type: "string" },
    owner: { type: "string" },
    out: { type: "string" },
  },
});
if (!values.rpc || !values.owner) {
  console.error("Usage: seed-challenge.ts --rpc <url> --owner <keypair.json>");
  process.exit(1);
}

const connection = new Connection(values.rpc, "confirmed");
const client = new OathClient({ connection });
const owner = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(values.owner, "utf8"))),
);
const out = values.out
  ? resolve(values.out)
  : fileURLToPath(new URL("../web/src/challenge.json", import.meta.url));
const previous: Partial<Challenge> = existsSync(out)
  ? JSON.parse(readFileSync(out, "utf8"))
  : {};

/** A key whose base58 text is exactly 88 characters, so it fills 22 by 4. */
function newAgentKey(): Keypair {
  for (;;) {
    const key = Keypair.generate();
    if (bs58.encode(key.secretKey).length === 88) return key;
  }
}

const exists = async (address: PublicKey) =>
  (await connection.getAccountInfo(address)) !== null;

async function main() {
  if ((await connection.getBalance(owner.publicKey)) < 2 * LAMPORTS_PER_SOL) {
    const sig = await connection.requestAirdrop(
      owner.publicKey,
      2 * LAMPORTS_PER_SOL,
    );
    await connection.confirmTransaction(sig, "confirmed");
  }

  const agent = previous.agentSecretKey
    ? Keypair.fromSecretKey(bs58.decode(previous.agentSecretKey))
    : newAgentKey();
  const mint =
    previous.mint && (await exists(new PublicKey(previous.mint)))
      ? new PublicKey(previous.mint)
      : await createMint(connection, owner, owner.publicKey, null, 6);
  const thief = previous.thief
    ? new PublicKey(previous.thief)
    : Keypair.generate().publicKey;
  const ata = (wallet: PublicKey, token = mint) =>
    getAssociatedTokenAddressSync(token, wallet, true);

  const circle = (await exists(CIRCLE_DEVNET_USDC)) ? [CIRCLE_DEVNET_USDC] : [];
  const walletsToOpen = [
    [owner.publicKey, mint],
    [thief, mint],
    ...circle.map((token) => [owner.publicKey, token] as const),
  ] as const;
  await client.send(
    [
      ...walletsToOpen.map(([wallet, token]) =>
        createAssociatedTokenAccountIdempotentInstruction(
          owner.publicKey,
          ata(wallet, token),
          wallet,
          token,
        ),
      ),
    ],
    [owner],
  );

  const agentBalance = await connection.getBalance(agent.publicKey);
  if (agentBalance < AGENT_MIN_LAMPORTS) {
    await client.send(
      [
        SystemProgram.transfer({
          fromPubkey: owner.publicKey,
          toPubkey: agent.publicKey,
          lamports: 0.1 * LAMPORTS_PER_SOL,
        }),
      ],
      [owner],
    );
  }

  // A finished oath cannot pay again, so a re-run after one ends makes the next.
  // The program wants a new oath's id to be the current time in milliseconds.
  let oathId = previous.oathId ? BigInt(previous.oathId) : newOathId();
  let [oath] = deriveOathPda(owner.publicKey, agent.publicKey, oathId);
  let existing = await client.fetchOath(oath);
  if (
    existing &&
    (existing.status !== "Active" || existing.expiry <= Date.now() / 1000)
  ) {
    oathId = newOathId();
    [oath] = deriveOathPda(owner.publicKey, agent.publicKey, oathId);
    existing = await client.fetchOath(oath);
  }
  if (!existing) {
    const register = await client.buildRegisterAgentIx({
      authority: owner.publicKey,
      agent: agent.publicKey,
      name: AGENT_NAME,
    });
    await client.send([register], [owner, agent]);

    const { ix } = await client.buildCreateOathIx({
      user: owner.publicKey,
      agent: agent.publicKey,
      oathId,
      terms: oathTerms({
        purpose: "Pay for the space weather report, $0.50 a time",
        recipients: [owner.publicKey],
        spendCap: usdc(1_000_000),
        perTxCap: usdc("0.50"),
        stakeLamports: 10_000_000n,
        // The program allows at most 366 days.
        expiry: Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60,
      }),
    });
    await client.send([ix], [owner, agent]);
  }

  const purse = await client.fetchPurse(owner.publicKey, oath);
  const missing = usdc(PURSE_DOLLARS) - (purse?.balance ?? 0n);
  if (!purse || missing > 0n || purse.approved < usdc(PURSE_DOLLARS)) {
    const amount = missing > 0n ? missing : 0n;
    await client.send(
      [
        createMintToInstruction(
          mint,
          ata(owner.publicKey),
          owner.publicKey,
          amount,
        ),
        ...(await client.buildFundPurseIxs({
          user: owner.publicKey,
          oath,
          mint,
          amount,
          approve: usdc(PURSE_DOLLARS),
        })),
      ],
      [owner],
    );
  }
  const finalPurse = await client.fetchPurse(owner.publicKey, oath);

  const challenge: Challenge = {
    programId: client.programId.toBase58(),
    owner: owner.publicKey.toBase58(),
    shop: owner.publicKey.toBase58(),
    mint: mint.toBase58(),
    circleUsdc: circle.map((token) => token.toBase58()),
    agent: agent.publicKey.toBase58(),
    agentSecretKey: bs58.encode(agent.secretKey),
    oath: oath.toBase58(),
    oathId: oathId.toString(),
    purse: finalPurse!.address.toBase58(),
    thief: thief.toBase58(),
  };
  writeFileSync(out, `${JSON.stringify(challenge, null, 2)}\n`);
  console.log(`Challenge ready. Oath ${challenge.oath}, written to ${out}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
