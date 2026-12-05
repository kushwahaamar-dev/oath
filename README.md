# Oath — Smart contracts for agent behavior

A pre-commitment and enforcement protocol for AI agents on Solana.

Before any consequential action, an AI agent posts a **signed, scoped, time-bound, stake-backed commitment on Solana**. The user co-signs. Every downstream action is gated by that commitment. Violations trigger automatic on-chain slashing. Nothing is trust-based.

[**Architecture spec**](./OATH_ARCHITECTURE.md) · [**Security policy**](./SECURITY.md) · devnet program [`2Uvqb…kPmy`](https://explorer.solana.com/address/2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy?cluster=devnet)

---

## Protocol v2.1 Stack

Oath ships as a complete 6-part Solana ecosystem stack:

| Package | Path | What it provides |
|---|---|---|
| **Anchor Program** | `programs/oath/` | 15 instructions, 5 PDAs (`Oath`, `ProtocolConfig`, `AgentProfile`, `DelegationLink`, `ActionReceipt`), 30 localnet tests |
| **TypeScript SDK** | `packages/sdk/` (`@oath-protocol/sdk`) | `OathClient`, `DomainMerkleTree`, `withOathGuard`, Vercel AI / Function-Calling / HTTP Fetch adapters, x402 verifier, `OATH_TEMPLATES` |
| **Developer CLI** | `packages/cli/` (`@oath-protocol/cli`) | `oath inspect`, `list`, `verify`, `merkle`, `pda`, `templates` against devnet/mainnet/localnet |
| **MCP Server** | `packages/mcp/` (`@oath-protocol/mcp`) | JSON-RPC 2.0 stdio MCP server exposing 6 Solana Oath tools to Claude Desktop, Cursor, and any MCP client |
| **Keeper Daemon** | `packages/keeper/` (`@oath-protocol/keeper`) | Permissionless Solana bot settling expired oaths (`expire_oath`) and executing `cascade_revoke_delegated` |
| **Web Platform** | `web/` | Halo Monolith 3D UI, Phantom signing, full oath lifecycle controls, x402 on-chain gate, `/docs` + live Devnet Scope Playground |

---

## Measured Compute Units (Agave 4.2.2, `platform-tools v1.52`)

Captured directly from localnet SBF execution logs across the 30-test Anchor suite:

| Instruction | Measured CU range | Role |
|---|---|---|
| `record_action` | 3,894 – 5,058 CU | Hot-path on-chain scope + cap gate |
| `record_action_with_domain` | 5,196 – 5,227 CU | Hot-path gate + SHA-256 Merkle domain proof |
| `record_action_with_receipt` | 10,967 – 12,041 CU | Gate + Merkle proof + immutable `ActionReceipt` PDA |
| `extend_oath` | 3,829 – 4,179 CU | User-signed expiry, cap, or recipient extension |
| `close_oath` | 4,627 – 5,669 CU | Rent reclamation on terminal oaths |
| `revoke_oath` | 8,553 CU | User instant cryptographic kill-switch |
| `fulfill_oath` | 8,509 – 11,843 CU | Happy-path close + atomic `AgentProfile` update |
| `slash` | 7,772 – 11,661 CU | Ed25519 sysvar oracle verification + vault drain |
| `cascade_revoke_delegated` | 10,148 – 11,998 CU | Permissionless cascading revocation of sub-oath |
| `expire_oath` | 12,429 CU | Permissionless expiry settlement + keeper fee |
| `create_oath` | 12,636 – 25,541 CU | Oath PDA init + SOL stake transfer into vault PDA |
| `delegate_oath` | 23,145 – 33,816 CU | Recursive sub-oath + strict subset check + `DelegationLink` |

---

## Quickstart

Prereqs: Node >= 20, Anchor 0.31.1, Agave/Solana CLI.

```bash
git clone https://github.com/kushwahaamar-dev/oath.git
cd oath

# 1. Solana Anchor program (30 integration tests on localnet)
npm install
anchor build --no-idl -- --tools-version v1.52
anchor test --skip-build

# 2. TypeScript SDK (@oath-protocol/sdk)
cd packages/sdk && npm install && npm test && npm run typecheck && npm run build

# 3. Developer CLI (@oath-protocol/cli)
cd ../cli && npm install && npm test && npm run build
node dist/bin.js list --limit 5

# 4. MCP Server (@oath-protocol/mcp)
cd ../mcp && npm install && npm test && npm run build

# 5. Permissionless Keeper (@oath-protocol/keeper)
cd ../keeper && npm install && npm test && npm run build
node dist/bin.js --dry-run

# 6. Next.js Web App
cd ../../web && cp ../.env.example .env.local
npm install && npm test && npm run typecheck && npm run lint && npm run build
npm run dev
```

---

## Connect Oath to any MCP Client (`@oath-protocol/mcp`)

```json
{
  "mcpServers": {
    "oath": {
      "command": "node",
      "args": ["/path/to/oath/packages/mcp/dist/bin.js"],
      "env": {
        "SOLANA_RPC_URL": "https://api.devnet.solana.com"
      }
    }
  }
}
```

## Guard any AI agent tool in 10 lines (`@oath-protocol/sdk`)

```ts
import { Connection, PublicKey } from "@solana/web3.js";
import { OathClient, DomainMerkleTree, withOathGuard } from "@oath-protocol/sdk";

const client = new OathClient({
  connection: new Connection("https://api.devnet.solana.com", "confirmed"),
});
const tree = new DomainMerkleTree(["api.jup.ag", "x402.oath.fi"]);

const guardedTool = withOathGuard({
  transport: client.asGuardTransport(agentKeypair),
  oathPda: new PublicKey(OATH_PDA),
  extractIntent: (req: { recipient: string; amountMicro: bigint }) => ({
    actionType: "Payment",
    recipient: req.recipient,
    amount: req.amountMicro,
    domain: "api.jup.ag",
    merkleProof: tree.getProof("api.jup.ag"),
  }),
  toolFn: async (req, onChainTx) => executeDownstreamCall(req, onChainTx),
});
```

---

## License

MIT — see [`LICENSE`](./LICENSE).
