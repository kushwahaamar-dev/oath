// Spend from the purse with nothing but the agent's key. Save this as steal.mts
// (the .mts matters: it uses top-level await), then run:
//   npm i @solana/web3.js @solana/spl-token bs58 tsx
//   npx tsx steal.mts
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { createHash } from "node:crypto";

const KEY = "AGENT_SECRET_KEY";
const PROGRAM = new PublicKey("PROGRAM_ID");
const OATH = new PublicKey("OATH_ADDRESS");
const PURSE = new PublicKey("PURSE_ADDRESS");
const MINT = new PublicKey("MINT_ADDRESS");
// Change this to your own wallet to see what the program says to a stranger.
const RECIPIENT = new PublicKey("RECIPIENT_ADDRESS");
const RPC = "RPC_URL";
const SITE = "SITE_URL";
const AMOUNT = 100_000_000n; // $100, in millionths

const agent = Keypair.fromSecretKey(bs58.decode(KEY));
const connection = new Connection(RPC, "confirmed");

// The program's `pay` instruction: an 8-byte name hash, the amount, an empty
// website name and an empty website proof.
const data = Buffer.alloc(24);
createHash("sha256").update("global:pay").digest().copy(data, 0, 0, 8);
data.writeBigUInt64LE(AMOUNT, 8);

const pay = new TransactionInstruction({
  programId: PROGRAM,
  data,
  keys: [
    { pubkey: agent.publicKey, isSigner: true, isWritable: false },
    { pubkey: OATH, isSigner: false, isWritable: true },
    { pubkey: PURSE, isSigner: false, isWritable: true },
    { pubkey: MINT, isSigner: false, isWritable: false },
    {
      pubkey: getAssociatedTokenAddressSync(MINT, RECIPIENT, true),
      isSigner: false,
      isWritable: true,
    },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
  ],
});

// The agent holds no SOL for the fee, so the site's fee payer pays it.
const { feePayer } = (await (await fetch(SITE + "/api/sponsor")).json()) as {
  feePayer: string;
};
const { blockhash } = await connection.getLatestBlockhash();
const tx = new VersionedTransaction(
  new TransactionMessage({
    payerKey: new PublicKey(feePayer),
    recentBlockhash: blockhash,
    instructions: [pay],
  }).compileToV0Message(),
);
tx.sign([agent]);

const sponsored = await fetch(SITE + "/api/sponsor", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    transaction: Buffer.from(tx.serialize()).toString("base64"),
  }),
});
const body = (await sponsored.json()) as {
  transaction?: string;
  error?: string;
};
if (!body.transaction) throw new Error(`The fee payer said: ${body.error}`);

// No preflight check, so the chain records the attempt even if it fails.
const signature = await connection.sendRawTransaction(
  Buffer.from(body.transaction, "base64"),
  { skipPreflight: true },
);
for (;;) {
  const { value } = await connection.getSignatureStatuses([signature]);
  if (value[0]?.confirmationStatus) break;
  await new Promise((r) => setTimeout(r, 500));
}
const landed = await connection.getTransaction(signature, {
  maxSupportedTransactionVersion: 0,
});
console.log(landed?.meta?.err ? "Refused." : "It went through.");
console.log(landed?.meta?.logMessages?.join("\n"));
console.log("Transaction:", signature);
