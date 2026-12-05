import Link from "next/link";
import { ExternalLink, ShieldCheck, Terminal, Cpu, GitBranch } from "lucide-react";

import { ScopePlayground } from "@/components/docs/scope-playground";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import { env } from "@/lib/config";
import { explorerAddress } from "@/lib/explorer";

export const metadata = {
  title: "Oath Protocol — Developer Docs & SDK",
  description:
    "Integrate on-chain AI agent pre-commitments, Merkle domain proofs, recursive sub-oaths, and x402 verification on Solana.",
};

const INSTRUCTIONS = [
  { name: "create_oath", signer: "User + Agent", desc: "Allocates Oath PDA, locks agent SOL stake in system-owned Vault PDA, optionally updates AgentProfile." },
  { name: "record_action", signer: "Agent", desc: "Pre-commits action against caps, recipients, action types, and domain set." },
  { name: "record_action_with_domain", signer: "Agent", desc: "Verifies O(log N) SHA-256 sorted-pair Merkle proof for up to 65,536 whitelisted domains." },
  { name: "record_action_with_receipt", signer: "Agent", desc: "Records action and mints an immutable ActionReceipt PDA for on-chain CPI verification." },
  { name: "delegate_oath", signer: "Agent + Sub-Agent", desc: "Issues a strictly narrower recursive sub-oath (max depth 3) with DelegationLink PDA." },
  { name: "cascade_revoke_delegated", signer: "Permissionless", desc: "Propagates parent oath revocation or expiry down to active delegated child sub-oaths." },
  { name: "extend_oath", signer: "User", desc: "Extends expiry, raises spend/per-tx caps, or appends whitelisted recipients." },
  { name: "revoke_oath", signer: "User", desc: "Instant cryptographic kill switch. Status -> Revoked, stake returned." },
  { name: "slash", signer: "Permissionless", desc: "Verifies Ed25519 oracle attestation via instructions sysvar; drains vault to user." },
  { name: "fulfill_oath", signer: "User", desc: "Happy-path close. Status -> Fulfilled, returns stake to agent." },
  { name: "expire_oath", signer: "Permissionless", desc: "Settles expired oaths; pays optional keeper fee from ProtocolConfig." },
  { name: "close_oath", signer: "User", desc: "Reclaims rent on terminal oaths once the stake vault is empty." },
  { name: "register_agent", signer: "Authority + Agent", desc: "Creates or updates O(1) on-chain AgentProfile identity and reputation PDA." },
  { name: "initialize_config / update_config", signer: "Authority", desc: "Rotates slash oracle, configures keeper fee, minimum stake, or pause switch." },
];

const SDK_SNIPPET = `import { Connection, PublicKey } from "@solana/web3.js";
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
});`;

const CLI_SNIPPET = `# Inspect any live on-chain Oath PDA
oath inspect <OATH_PDA>

# List active oaths for an agent
oath list --agent <AGENT_PUBKEY> --status Active

# Pre-flight verify an action intent (exit 0 = allowed, exit 1 = denied)
oath verify <OATH_PDA> --action Payment --recipient <PK> --amount 45

# Build a SHA-256 domain Merkle root & inclusion proof
oath merkle --domains api.jup.ag,x402.oath.fi --prove api.jup.ag`;

const VERIFY_SNIPPET = `curl -X POST https://oath.fi/api/oath/<OATH_PDA>/verify \\
  -H "content-type: application/json" \\
  -d '{
    "action_type": "Payment",
    "recipient": "<RECIPIENT_PUBKEY>",
    "amount_usdc": 45
  }'`;

export default function DocsPage(): JSX.Element {
  return (
    <>
      <SiteHeader programId={env.NEXT_PUBLIC_OATH_PROGRAM_ID} />
      <main className="relative min-h-[calc(100vh-3.5rem)] overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(ellipse_at_top,_hsl(250_90%_65%_/_0.10),_transparent_55%)]" />

        <div className="container relative mx-auto max-w-5xl px-6 py-12 space-y-12">
          <header className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
              <Badge variant="outline">Protocol v2</Badge>
              <span>Solana Devnet</span>
              <span>·</span>
              <a
                href={explorerAddress(env.NEXT_PUBLIC_OATH_PROGRAM_ID)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                {env.NEXT_PUBLIC_OATH_PROGRAM_ID}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <h1 className="font-display text-4xl tracking-tight md:text-5xl">
              Developer integration &amp; protocol reference
            </h1>
            <p className="max-w-2xl font-ui text-base text-muted-foreground">
              Bind any AI agent framework (Solana Agent Kit, Vercel AI SDK, LangChain, or MCP)
              to an on-chain Solana commitment in ten lines of TypeScript.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/chat"
                className="rounded-full bg-primary px-5 py-2 font-ui text-xs font-semibold uppercase tracking-[0.18em] text-primary-foreground transition hover:opacity-90"
              >
                Try live demo
              </Link>
              <Link
                href="/dashboard"
                className="rounded-full border border-white/15 px-5 py-2 font-ui text-xs uppercase tracking-[0.18em] text-foreground transition hover:bg-white/5"
              >
                View on-chain ledger
              </Link>
            </div>
          </header>

          {/* 3-column capability cards */}
          <section className="grid gap-4 md:grid-cols-3">
            <FeatureCard
              icon={<ShieldCheck className="h-4 w-4 text-[hsl(var(--oath-ok))]" />}
              title="Fail-closed SDK guard"
              body="withOathGuard pre-commits record_action on Solana before invoking any tool. If Solana reverts, the tool never executes."
            />
            <FeatureCard
              icon={<GitBranch className="h-4 w-4 text-primary" />}
              title="Recursive sub-oaths"
              body="Authorized agents can delegate strictly narrower sub-oaths (budget, expiry, actions, recipients) up to depth 3."
            />
            <FeatureCard
              icon={<Cpu className="h-4 w-4 text-amber-400" />}
              title="On-chain Merkle domains"
              body="Verify inclusion across up to 65,536 allowed API domains with a single 32-byte SHA-256 root stored on the Oath PDA."
            />
          </section>

          {/* Interactive live devnet simulator */}
          <ScopePlayground />

          {/* SDK snippet */}
          <section className="chamber-surface rounded-[24px] border border-white/10 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
                  packages/sdk · @oath-protocol/sdk
                </div>
                <h2 className="mt-1 font-display text-2xl">
                  Wrap any agent tool with on-chain enforcement
                </h2>
              </div>
              <Badge variant="outline" className="font-mono">TypeScript</Badge>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-white/10 bg-black/50 p-4 font-mono text-xs leading-relaxed text-zinc-200">
              <code>{SDK_SNIPPET}</code>
            </pre>
          </section>

          {/* CLI & External Verifier side-by-side */}
          <section className="grid gap-6 md:grid-cols-2">
            <div className="chamber-surface rounded-[24px] border border-white/10 p-6 space-y-3">
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
                <Terminal className="h-3.5 w-3.5" />
                <span>packages/cli · @oath-protocol/cli</span>
              </div>
              <h2 className="font-display text-xl">Developer CLI</h2>
              <pre className="overflow-x-auto rounded-xl border border-white/10 bg-black/50 p-4 font-mono text-xs leading-relaxed text-zinc-200">
                <code>{CLI_SNIPPET}</code>
              </pre>
            </div>

            <div className="chamber-surface rounded-[24px] border border-white/10 p-6 space-y-3">
              <div className="font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
                HTTP Verifier · x402 &amp; MCP Gate
              </div>
              <h2 className="font-display text-xl">Stateless RPC verification</h2>
              <p className="font-ui text-xs text-muted-foreground">
                Paid APIs verify <code className="font-mono text-foreground">x-oath-pda</code> headers
                directly against Solana or call the verifier endpoint before serving requests.
              </p>
              <pre className="overflow-x-auto rounded-xl border border-white/10 bg-black/50 p-4 font-mono text-xs leading-relaxed text-zinc-200">
                <code>{VERIFY_SNIPPET}</code>
              </pre>
            </div>
          </section>

          {/* Instruction matrix */}
          <section className="chamber-surface overflow-hidden rounded-[24px] border border-white/10">
            <div className="border-b border-white/10 px-6 py-4">
              <div className="font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
                Anchor Program · 15 Instructions · 5 PDAs
              </div>
              <h2 className="mt-1 font-display text-2xl">On-chain instruction set</h2>
            </div>
            <div className="divide-y divide-white/5">
              {INSTRUCTIONS.map((ix) => (
                <div
                  key={ix.name}
                  className="grid grid-cols-1 gap-2 px-6 py-3.5 md:grid-cols-12 md:items-center"
                >
                  <div className="font-mono text-xs text-foreground md:col-span-4">
                    {ix.name}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground md:col-span-3">
                    {ix.signer}
                  </div>
                  <div className="font-ui text-xs text-muted-foreground md:col-span-5">
                    {ix.desc}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

function FeatureCard({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}): JSX.Element {
  return (
    <div className="chamber-surface rounded-2xl border border-white/10 p-5 space-y-2.5">
      <div className="flex items-center gap-2">
        {icon}
        <h3 className="font-ui text-sm font-semibold text-foreground">{title}</h3>
      </div>
      <p className="font-ui text-xs leading-relaxed text-muted-foreground">{body}</p>
    </div>
  );
}
