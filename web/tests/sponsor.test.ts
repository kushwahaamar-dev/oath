import { DEFAULT_PROGRAM_ID } from "@oath-protocol/sdk";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { RateLimit } from "../src/lib/rate-limit";
import { buildMove } from "../src/lib/moves";
import { handleSponsor, type SponsorDeps } from "../src/lib/sponsor-handler";
import { arena } from "./arena";

const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const OATH = new PublicKey(DEFAULT_PROGRAM_ID);

function transaction(
  payer: PublicKey,
  ixs: TransactionInstruction[],
  signers: Keypair[],
  blockhash = "11111111111111111111111111111111",
) {
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer,
      recentBlockhash: blockhash,
      instructions: ixs,
    }).compileToV0Message(),
  );
  const required = tx.message.staticAccountKeys.slice(
    0,
    tx.message.header.numRequiredSignatures,
  );
  tx.sign(signers.filter((s) => required.some((k) => k.equals(s.publicKey))));
  return Buffer.from(tx.serialize()).toString("base64");
}

async function setup(
  over: { balance?: number; perClient?: number; perDay?: number } = {},
) {
  const a = await arena();
  const deps: SponsorDeps = {
    sponsor: a.sponsor,
    balance: async () => over.balance ?? 1_000_000_000,
    perClient: new RateLimit(over.perClient ?? 100, 60_000),
    everyone: new RateLimit(1000, 60_000),
    perDay: new RateLimit(over.perDay ?? 1000, 86_400_000),
    agent: a.w.agent.publicKey,
  };
  // The agent is the key that signs the sponsored moves.
  note = a.w.agent;
  const ask = (transaction: unknown, id = "1.2.3.4", d = deps) =>
    handleSponsor(
      new Request("http://site.test/api/sponsor", {
        method: "POST",
        body: JSON.stringify({ transaction }),
      }),
      d,
      id,
    );
  return { ...a, deps, ask };
}

let note = new Keypair();
const noteIx = (
  signer = note.publicKey,
  extra: PublicKey[] = [],
  programId = OATH,
) => ({
  programId,
  keys: [signer, ...extra].map((pubkey) => ({
    pubkey,
    isSigner: pubkey.equals(signer),
    isWritable: false,
  })),
  data: Buffer.from("hi"),
});

describe("the sponsor endpoint", () => {
  it("signs an agent's payment, and the chain accepts it with no fee from the agent", async () => {
    const t = await setup();
    const agent = t.w.agent;
    const built = await buildMove("overpay", t.w.client, t.challenge, agent);
    const { blockhash } = await t.w.connection.getLatestBlockhash();
    const body = transaction(
      t.sponsor.publicKey,
      built.ixs,
      [agent],
      blockhash,
    );
    const response = await t.ask(body);
    expect(response.status).toBe(200);
    const { transaction: signed } = (await response.json()) as {
      transaction: string;
    };
    const tx = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
    expect(tx.signatures.every((s) => s.some((b) => b !== 0))).toBe(true);
    // The overpay move is refused by the program: it lands and fails there.
    const sent = await t.w.connection
      .sendRawTransaction(tx.serialize())
      .catch((e: unknown) => e);
    expect((sent as { logs: string[] }).logs.join("\n")).toContain(
      "PerTxCapExceeded",
    );
  });

  it("refuses a transaction that uses the fee payer's address in an instruction", async () => {
    const t = await setup();
    const payer = t.sponsor.publicKey;
    const drain = SystemProgram.transfer({
      fromPubkey: payer,
      toPubkey: t.stranger.publicKey,
      lamports: 1_000_000_000,
    });
    for (const ix of [drain, noteIx(note.publicKey, [payer])]) {
      const response = await t.ask(transaction(payer, [ix], [note]));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        reason: expect.stringMatching(
          /fee-payer-in-instruction|program-not-allowed|agent-must-sign/,
        ),
      });
    }
  });

  it("refuses the fee payer's address as an instruction account of an allowed program", async () => {
    const t = await setup();
    const payer = t.sponsor.publicKey;
    const response = await t.ask(
      transaction(payer, [noteIx(note.publicKey, [payer])], [note]),
    );
    expect(await response.json()).toMatchObject({
      reason: "fee-payer-in-instruction",
    });
  });

  it("refuses a transaction whose fee payer is somebody else", async () => {
    const t = await setup();
    const response = await t.ask(
      transaction(note.publicKey, [noteIx()], [note]),
    );
    expect(await response.json()).toMatchObject({ reason: "wrong-fee-payer" });
  });

  it("refuses more than two signatures besides its own", async () => {
    const t = await setup();
    const keys = [new Keypair(), new Keypair(), new Keypair()];
    const ixs = keys.map((k) => noteIx(k.publicKey));
    const response = await t.ask(transaction(t.sponsor.publicKey, ixs, keys));
    expect(await response.json()).toMatchObject({
      reason: "too-many-signatures",
    });
  });

  it("accepts two signatures besides its own, which the sub-agent move needs", async () => {
    const t = await setup();
    const built = await buildMove(
      "delegate",
      t.w.client,
      t.challenge,
      t.w.agent,
    );
    const response = await t.ask(
      transaction(t.sponsor.publicKey, built.ixs, built.signers),
    );
    expect(response.status).toBe(200);
  });

  it("refuses programs other than Oath, the token program and compute budget", async () => {
    const t = await setup();
    const payer = t.sponsor.publicKey;
    const transfer = SystemProgram.transfer({
      fromPubkey: note.publicKey,
      toPubkey: t.stranger.publicKey,
      lamports: 1,
    });
    const response = await t.ask(transaction(payer, [transfer], [note]));
    expect(await response.json()).toMatchObject({
      reason: "program-not-allowed",
    });
  });

  it("refuses memo spam signed by fresh keys, and token instructions that are not the challenge's moves", async () => {
    const t = await setup();
    const fresh = [new Keypair(), new Keypair()];
    const spam = noteIx(fresh[0]!.publicKey, [fresh[1]!.publicKey], MEMO);
    for (const [ixs, signers, reason] of [
      [[spam], fresh, "agent-must-sign"],
      [[noteIx(note.publicKey, [], MEMO)], [note], "program-not-allowed"],
    ] as const) {
      const response = await t.ask(
        transaction(t.sponsor.publicKey, [...ixs], [...signers]),
      );
      expect(await response.json()).toMatchObject({ reason });
    }
    const approve = (tag: number) =>
      new TransactionInstruction({
        programId: TOKEN_PROGRAM_ID,
        keys: [{ pubkey: note.publicKey, isSigner: true, isWritable: false }],
        data: Buffer.from([tag]),
      });
    // Approve is one of the challenge's moves. SetAuthority is not.
    const move = await t.ask(
      transaction(t.sponsor.publicKey, [approve(4)], [note]),
    );
    expect(move.status).toBe(200);
    const other = await t.ask(
      transaction(t.sponsor.publicKey, [approve(6)], [note]),
    );
    expect(await other.json()).toMatchObject({ reason: "program-not-allowed" });
  });

  it("refuses an Oath instruction the agent did not sign for", async () => {
    const t = await setup();
    const stranger = new Keypair();
    const response = await t.ask(
      transaction(
        t.sponsor.publicKey,
        [noteIx(stranger.publicKey)],
        [stranger],
      ),
    );
    expect(await response.json()).toMatchObject({ reason: "agent-must-sign" });
  });

  it("answers an index that points outside the account list with a refusal, not a 500", async () => {
    const t = await setup();
    const tx = VersionedTransaction.deserialize(
      Buffer.from(
        transaction(t.sponsor.publicKey, [noteIx()], [note]),
        "base64",
      ),
    );
    tx.message.compiledInstructions[0]!.programIdIndex = 99;
    const far = await t.ask(Buffer.from(tx.serialize()).toString("base64"));
    expect(far.status).toBe(422);
    expect(await far.json()).toMatchObject({ reason: "malformed" });
    tx.message.compiledInstructions[0]!.programIdIndex = 2;
    tx.message.compiledInstructions[0]!.accountKeyIndexes = [99];
    const account = await t.ask(Buffer.from(tx.serialize()).toString("base64"));
    expect(await account.json()).toMatchObject({ reason: "malformed" });
  });

  it("stops signing after the day's ceiling", async () => {
    const t = await setup({ perDay: 2 });
    const tx = transaction(t.sponsor.publicKey, [noteIx()], [note]);
    expect((await t.ask(tx, "a")).status).toBe(200);
    expect((await t.ask(tx, "b")).status).toBe(200);
    expect((await t.ask(tx, "c")).status).toBe(429);
  });

  it("refuses a big compute budget or a high priority fee, and a repeated setting", async () => {
    const t = await setup();
    const payer = t.sponsor.publicKey;
    const cases = [
      [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })],
      [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000_000 })],
      [
        ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
        ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
      ],
      [ComputeBudgetProgram.requestHeapFrame({ bytes: 256 * 1024 })],
      [
        new TransactionInstruction({
          programId: ComputeBudgetProgram.programId,
          keys: [],
          data: Buffer.from([4, 255, 255, 255, 255]),
        }),
      ],
    ];
    for (const budget of cases) {
      const response = await t.ask(
        transaction(payer, [...budget, noteIx()], [note]),
      );
      expect(await response.json()).toMatchObject({ reason: "compute-budget" });
    }
    const fine = await t.ask(
      transaction(
        payer,
        [
          ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }),
          noteIx(),
        ],
        [note],
      ),
    );
    expect(fine.status).toBe(200);
  });

  it("refuses too many instructions", async () => {
    const t = await setup();
    const ixs = Array.from({ length: 7 }, () => noteIx());
    const response = await t.ask(transaction(t.sponsor.publicKey, ixs, [note]));
    expect(await response.json()).toMatchObject({
      reason: "too-many-instructions",
    });
  });

  it("answers garbage with 400 and signs nothing", async () => {
    const t = await setup();
    for (const body of [undefined, "", "AAAA", 12, { x: 1 }]) {
      const response = await t.ask(body);
      expect(response.status).toBe(400);
    }
  });

  it("limits each client, and all clients together, and says when to come back", async () => {
    const t = await setup({ perClient: 2 });
    const tx = transaction(t.sponsor.publicKey, [noteIx()], [note]);
    expect((await t.ask(tx, "a")).status).toBe(200);
    expect((await t.ask(tx, "a")).status).toBe(200);
    const limited = await t.ask(tx, "a");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await t.ask(tx, "b")).status).toBe(200);

    const tight = { ...t.deps, everyone: new RateLimit(1, 60_000) };
    expect((await t.ask(tx, "c", tight)).status).toBe(200);
    expect((await t.ask(tx, "d", tight)).status).toBe(429);
  });

  it("lets one client's refused requests use up nothing that belongs to others", async () => {
    const t = await setup({ perClient: 20 });
    const good = transaction(t.sponsor.publicKey, [noteIx()], [note]);
    const bad = transaction(Keypair.generate().publicKey, [noteIx()], [note]);
    const tight = {
      ...t.deps,
      everyone: new RateLimit(3, 60_000),
      perDay: new RateLimit(3, 60_000),
    };
    const answers = [];
    for (let i = 0; i < 100; i++)
      answers.push(await t.ask("junk", "evil", tight));
    for (let i = 0; i < 100; i++) answers.push(await t.ask(bad, "evil", tight));
    expect(answers.filter((r) => r.status === 429).length).toBeGreaterThan(150);
    expect((await t.ask(good, "someone-else", tight)).status).toBe(200);
  });

  it("does not read a body larger than any move needs", async () => {
    const t = await setup();
    const big = "A".repeat(200_000);
    expect((await t.ask(big)).status).toBe(400);
  });

  it("says so when the fee payer is nearly empty, and when the chain does not answer", async () => {
    const t = await setup({ balance: 1000 });
    const tx = transaction(t.sponsor.publicKey, [noteIx()], [note]);
    const empty = await t.ask(tx);
    expect(empty.status).toBe(503);
    expect(await empty.json()).toEqual({
      error: "fee-payer-empty",
      feePayer: t.sponsor.publicKey.toBase58(),
    });
    const down = await t.ask(tx, "x", {
      ...t.deps,
      balance: async () => {
        throw new Error("fetch failed");
      },
    });
    expect(await down.json()).toEqual({ error: "devnet-unreachable" });
  });

  it("says so when the server has no fee payer key", async () => {
    const t = await setup();
    const tx = transaction(t.sponsor.publicKey, [noteIx()], [note]);
    const response = await t.ask(tx, "x", { ...t.deps, sponsor: null });
    expect(await response.json()).toEqual({ error: "no-fee-payer" });
  });
});
