# Oath — Smart contracts for agent behavior

A pre-commitment and enforcement protocol for AI agents on Solana.

Before any consequential action, an AI agent posts a **signed, scoped, time-bound, stake-backed commitment on Solana**. The user co-signs. Every downstream action is gated by that commitment. Violations trigger automatic on-chain slashing. Nothing is trust-based.

[**Architecture spec**](./OATH_ARCHITECTURE.md) · [**Security policy**](./SECURITY.md) · devnet program [`2Uvqb…kPmy`](https://explorer.solana.com/address/2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy?cluster=devnet)

---

## Protocol v2 Architecture

Oath ships as a full Solana stack — on-chain Anchor program, TypeScript SDK, developer CLI, and Next.js web platform:

| Package | Path | What it provides |
|---|---|---|
| **Anchor Program** | `programs/oath/` | 13 instructions, 4 PDAs (`Oath`, `ProtocolConfig`, `AgentProfile`, `DelegationLink`), 27 integration tests |
| **TypeScript SDK** | `packages/sdk/` (`@oath-protocol/sdk`) | `OathClient`, `DomainMerkleTree`, `withOathGuard` fail-closed middleware, `verifyX402OathRequest`, `OATH_TEMPLATES` |
| **Developer CLI** | `packages/cli/` (`@oath-protocol/cli`) | `oath inspect`, `list`, `verify`, `merkle`, `pda`, `templates` against devnet/mainnet/localnet |
| **Web Platform** | `web/` | Halo Monolith 3D UI, Phantom signing, full oath lifecycle controls, x402 on-chain verifier, `/docs` reference |

### On-chain instruction set (13 instructions)

- **Core lifecycle:** `create_oath`, `record_action`, `fulfill_oath`, `revoke_oath`, `slash`, `expire_oath`, `close_oath`
- **Merkle domain enforcement:** `record_action_with_domain` (O(log N) SHA-256 sorted-pair Merkle proof verification for up to 65,536 whitelisted domains)
- **Recursive sub-oaths:** `delegate_oath` (authorized agents delegate strictly narrower sub-oaths up to depth 3 with `DelegationLink` PDAs)
- **Dynamic amendments:** `extend_oath` (user-signed expiry extension, cap increases, and recipient additions)
- **Identity & governance:** `register_agent` (`AgentProfile` PDA), `initialize_config`, `update_config` (rotatable oracle pubkey, keeper fee, minimum stake, circuit-breaker pause)

---

## Quickstart

Prereqs: Node >= 20, Anchor 0.31.1, Agave/Solana CLI.

```bash
git clone https://github.com/kushwahaamar-dev/oath.git
cd oath

# 1. Solana Anchor program (27 integration tests on localnet)
npm install
anchor build --no-idl -- --tools-version v1.52
anchor test --skip-build

# 2. TypeScript SDK (@oath-protocol/sdk)
cd packages/sdk
npm install
npm test && npm run typecheck && npm run build

# 3. Developer CLI (@oath-protocol/cli)
cd ../cli
npm install
npm test && npm run typecheck && npm run build
node dist/bin.js list --limit 5

# 4. Next.js Web App
cd ../../web
cp ../.env.example .env.local
npm install
npm test && npm run typecheck && npm run lint && npm run build
npm run dev
```

---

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

## Demo scenes

1. **Happy path (`/chat`).** User describes a task. Gemini composes a scoped Oath (caps, stake, expiry, recipients, domains). ElevenLabs narrates the oath aloud. User signs in Phantom. Agent commits `record_action` on Solana and completes execution.
2. **Prompt injection / jailbreak (`/chat`).** Clicking `<AttackButton/>` injects a malicious transfer to an unwhitelisted wallet. Solana reverts with `RecipientNotAllowed`. The oracle signs an Ed25519 attestation, `slash()` drains the agent's stake vault to the user, and `<SlashBanner/>` displays the slash transaction.
3. **Full lifecycle (`/oath/[id]`).** User can **Fulfill** (returns stake), **Extend +2h**, **Revoke** (instant cryptographic kill switch), or any wallet can **Settle expired** permissionlessly once the window elapses.
4. **On-chain reputation (`/agents/[pubkey]`) & Developer reference (`/docs`).**

---

## License

MIT — see [`LICENSE`](./LICENSE).
