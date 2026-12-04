# `@oath-protocol/sdk`

TypeScript SDK for **Oath** — on-chain pre-commitment, Merkle domain enforcement, recursive sub-oaths, and fail-closed AI agent guards on Solana.

## Quickstart: Guard any AI agent tool in 10 lines

```ts
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { OathClient, DomainMerkleTree, withOathGuard } from "@oath-protocol/sdk";

const connection = new Connection("https://api.devnet.solana.com", "confirmed");
const client = new OathClient({ connection });
const tree = new DomainMerkleTree(["api.jup.ag", "x402.oath.fi"]);

const guardedSwap = withOathGuard({
  transport: client.asGuardTransport(agentKeypair),
  oathPda: new PublicKey(OATH_PDA),
  extractIntent: (req: { recipient: string; amountMicro: bigint }) => ({
    actionType: "TokenTransfer",
    recipient: req.recipient,
    amount: req.amountMicro,
    domain: "api.jup.ag",
    merkleProof: tree.getProof("api.jup.ag"),
  }),
  toolFn: async (req, onChainTx) => {
    // Runs ONLY after Solana confirms `record_action_with_domain`.
    return executeSwap(req, onChainTx);
  },
});
```

## Modules

- `OathClient`: Typed Anchor client for all 13 Oath v2 instructions + on-chain queries.
- `DomainMerkleTree`: Sorted-pair SHA-256 Merkle tree matching `programs/oath/src/merkle.rs`.
- `verifyActionScope`: Zero-latency local pre-flight scope verifier.
- `withOathGuard`: Fail-closed wrapper for LangChain, Vercel AI SDK, Solana Agent Kit, and MCP tools.
- `verifyX402OathRequest`: Server-side x402 + Oath header verifier for paid APIs.
- `OATH_TEMPLATES`: Pre-built policy templates for DeFi, Commerce, Research, Treasury, and MCP.
