import { Connection, PublicKey } from "@solana/web3.js";
import {
  DEFAULT_PROGRAM_ID,
  DomainMerkleTree,
  OATH_TEMPLATES,
  OathClient,
  deriveDelegationLinkPda,
  deriveOathPdas,
  type ActionType,
  type OathStatus,
} from "@oath-protocol/sdk";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr?: string;
}

const DEFAULT_RPC = "https://api.devnet.solana.com";

function parseFlags(argv: string[]): {
  positional: string[];
  flags: Record<string, string | boolean>;
} {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok.startsWith("--")) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(tok);
    }
  }
  return { positional, flags };
}

function flagString(
  flags: Record<string, string | boolean>,
  key: string,
): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function formatUsdc(micro: bigint): string {
  return `$${(Number(micro) / 1_000_000).toFixed(2)}`;
}

function formatSol(lamports: bigint): string {
  return `${(Number(lamports) / 1_000_000_000).toFixed(4)} SOL`;
}

export const HELP_TEXT = `oath — Developer CLI for the Oath Protocol on Solana

Usage:
  oath inspect <oath-pda> [--rpc <url>] [--json]
  oath list [--user <pk>] [--agent <pk>] [--status <status>] [--limit <n>] [--rpc <url>] [--json]
  oath verify <oath-pda> --action <ActionType> --recipient <pk> --amount <usdc> [--domain <d> --domains <csv>] [--rpc <url>] [--json]
  oath merkle --domains <d1,d2,...> [--prove <domain>] [--json]
  oath pda --user <pk> --agent <pk> --id <u64> [--program <pk>] [--json]
  oath templates [--json]
`;

export async function runCli(argv: string[]): Promise<CliResult> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    return { exitCode: 0, stdout: HELP_TEXT };
  }

  const { positional, flags } = parseFlags(rest);
  const asJson = Boolean(flags["json"]);
  const rpcUrl = flagString(flags, "rpc") ?? process.env.SOLANA_RPC_URL ?? DEFAULT_RPC;
  const programPk = flagString(flags, "program")
    ? new PublicKey(flagString(flags, "program")!)
    : DEFAULT_PROGRAM_ID;

  try {
    if (cmd === "templates") {
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(OATH_TEMPLATES, null, 2) + "\n" };
      }
      const lines = OATH_TEMPLATES.map(
        (t) =>
          `${t.id.padEnd(22)} [${t.category.padEnd(8)}] cap=$${t.spendCapUsdc} perTx=$${t.perTxCapUsdc} ${t.expiryHours}h stake=${t.stakeSol} SOL\n  ${t.description}`,
      );
      return { exitCode: 0, stdout: lines.join("\n\n") + "\n" };
    }

    if (cmd === "merkle") {
      const csv = flagString(flags, "domains");
      if (!csv) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: "Error: --domains <d1,d2,...> is required.\n",
        };
      }
      const domains = csv.split(",").map((s) => s.trim()).filter(Boolean);
      const tree = new DomainMerkleTree(domains);
      const prove = flagString(flags, "prove");
      const proof = prove ? tree.getProof(prove) : undefined;
      const payload = {
        domains: tree.domains,
        rootHex: tree.rootHex(),
        rootBytes: Array.from(tree.root()),
        ...(prove && proof
          ? {
              domain: prove,
              proofHex: proof.map((p) => Buffer.from(p).toString("hex")),
              verified: DomainMerkleTree.verify(prove, proof, tree.root()),
            }
          : {}),
      };
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(payload, null, 2) + "\n" };
      }
      const out = [
        `Domains (${tree.domains.length}): ${tree.domains.join(", ")}`,
        `Merkle Root: 0x${payload.rootHex}`,
      ];
      if (prove && proof) {
        out.push(`Proof for "${prove}" (${proof.length} siblings):`);
        for (const p of proof) {
          out.push(`  0x${Buffer.from(p).toString("hex")}`);
        }
      }
      return { exitCode: 0, stdout: out.join("\n") + "\n" };
    }

    if (cmd === "pda") {
      const userStr = flagString(flags, "user");
      const agentStr = flagString(flags, "agent");
      const idStr = flagString(flags, "id");
      if (!userStr || !agentStr || !idStr) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: "Error: --user, --agent, and --id are required.\n",
        };
      }
      const { oath, vault } = deriveOathPdas(
        new PublicKey(userStr),
        new PublicKey(agentStr),
        BigInt(idStr),
        programPk,
      );
      const [delegationLink] = deriveDelegationLinkPda(oath, programPk);
      const payload = {
        programId: programPk.toBase58(),
        oathPda: oath.toBase58(),
        stakeVaultPda: vault.toBase58(),
        delegationLinkPda: delegationLink.toBase58(),
      };
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(payload, null, 2) + "\n" };
      }
      return {
        exitCode: 0,
        stdout: [
          `Program:         ${payload.programId}`,
          `Oath PDA:        ${payload.oathPda}`,
          `Stake Vault PDA: ${payload.stakeVaultPda}`,
          `Delegation PDA:  ${payload.delegationLinkPda}`,
        ].join("\n") + "\n",
      };
    }

    const connection = new Connection(rpcUrl, "confirmed");
    const client = new OathClient({ connection, programId: programPk });

    if (cmd === "inspect") {
      const pdaStr = positional[0];
      if (!pdaStr) {
        return { exitCode: 1, stdout: "", stderr: "Error: <oath-pda> is required.\n" };
      }
      const oathPk = new PublicKey(pdaStr);
      const oath = await client.fetchOath(oathPk);
      if (!oath) {
        return { exitCode: 1, stdout: "", stderr: `Oath not found: ${pdaStr}\n` };
      }
      const link = await client.fetchDelegationLink(oathPk).catch(() => null);
      const payload = {
        oathPda: oath.oathPda.toBase58(),
        status: oath.status,
        oathId: oath.oathId.toString(),
        purpose: oath.purposeUri,
        user: oath.user.toBase58(),
        agent: oath.agent.toBase58(),
        spentUsdc: Number(oath.spent) / 1e6,
        spendCapUsdc: Number(oath.spendCap) / 1e6,
        perTxCapUsdc: Number(oath.perTxCap) / 1e6,
        stakeSol: Number(oath.stakeAmount) / 1e9,
        actionCount: oath.actionCount,
        allowedActionTypes: oath.allowedActionTypes,
        allowedRecipients: oath.allowedRecipients.map((r) => r.toBase58()),
        expiry: new Date(oath.expiry * 1000).toISOString(),
        createdAt: new Date(oath.createdAt * 1000).toISOString(),
        delegation: link
          ? { parentOath: link.parentOath.toBase58(), depth: link.depth }
          : null,
      };
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(payload, null, 2) + "\n" };
      }
      const lines = [
        `Oath #${oath.oathId} [${oath.status}]`,
        `  PDA:          ${oath.oathPda.toBase58()}`,
        `  Purpose:      ${oath.purposeUri}`,
        `  User:         ${oath.user.toBase58()}`,
        `  Agent:        ${oath.agent.toBase58()}`,
        `  Budget:       ${formatUsdc(oath.spent)} / ${formatUsdc(oath.spendCap)} (per-tx ${formatUsdc(oath.perTxCap)})`,
        `  Stake:        ${formatSol(oath.stakeAmount)} (vault ${oath.stakeVault.toBase58()})`,
        `  Actions:      ${oath.actionCount} recorded | allowed: ${oath.allowedActionTypes.join(", ")}`,
        `  Recipients:   ${oath.allowedRecipients.length} whitelisted`,
        `  Expiry:       ${payload.expiry}`,
        ...(link
          ? [`  Delegated:    depth=${link.depth} parent=${link.parentOath.toBase58()}`]
          : []),
      ];
      return { exitCode: 0, stdout: lines.join("\n") + "\n" };
    }

    if (cmd === "list") {
      const userFilter = flagString(flags, "user");
      const agentFilter = flagString(flags, "agent");
      const statusFilter = flagString(flags, "status") as OathStatus | undefined;
      const limit = Number(flagString(flags, "limit") ?? "20");
      if (!Number.isFinite(limit)) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: "Error: --limit must be a number.\n",
        };
      }

      let oaths = await client.fetchAllOaths();
      if (userFilter) {
        oaths = oaths.filter((o) => o.user.toBase58() === userFilter);
      }
      if (agentFilter) {
        oaths = oaths.filter((o) => o.agent.toBase58() === agentFilter);
      }
      if (statusFilter) {
        oaths = oaths.filter((o) => o.status === statusFilter);
      }
      oaths = oaths.slice(0, Math.max(1, limit));

      if (asJson) {
        return {
          exitCode: 0,
          stdout:
            JSON.stringify(
              oaths.map((o) => ({
                oathPda: o.oathPda.toBase58(),
                status: o.status,
                purpose: o.purposeUri,
                spentUsdc: Number(o.spent) / 1e6,
                spendCapUsdc: Number(o.spendCap) / 1e6,
                stakeSol: Number(o.stakeAmount) / 1e9,
              })),
              null,
              2,
            ) + "\n",
        };
      }
      if (oaths.length === 0) {
        return { exitCode: 0, stdout: "No oaths matched.\n" };
      }
      const lines = oaths.map(
        (o) =>
          `${o.oathPda.toBase58()}  ${o.status.padEnd(9)}  ${formatUsdc(o.spent).padStart(8)} / ${formatUsdc(o.spendCap).padEnd(8)}  ${o.purposeUri.slice(0, 44)}`,
      );
      return { exitCode: 0, stdout: lines.join("\n") + "\n" };
    }

    if (cmd === "verify") {
      const pdaStr = positional[0];
      const actionType = flagString(flags, "action") as ActionType | undefined;
      const recipient = flagString(flags, "recipient");
      const amountStr = flagString(flags, "amount");
      if (!pdaStr || !actionType || !recipient || !amountStr) {
        return {
          exitCode: 1,
          stdout: "",
          stderr:
            "Error: verify requires <oath-pda> --action <ActionType> --recipient <pk> --amount <usdc>\n",
        };
      }
      const domain = flagString(flags, "domain");
      const domainsCsv = flagString(flags, "domains");
      const merkleProof =
        domain && domainsCsv
          ? new DomainMerkleTree(domainsCsv.split(",")).getProof(domain)
          : undefined;

      const amountMicro = BigInt(Math.round(Number(amountStr) * 1_000_000));
      const { check } = await client.verifyOnChain(new PublicKey(pdaStr), {
        actionType,
        recipient,
        amount: amountMicro,
        domain,
        merkleProof,
      });

      if (asJson) {
        return {
          exitCode: check.allowed ? 0 : 1,
          stdout:
            JSON.stringify(
              check.allowed
                ? {
                    allowed: true,
                    remainingBudgetUsdc: Number(check.remainingBudgetAfter) / 1e6,
                  }
                : check,
              null,
              2,
            ) + "\n",
        };
      }
      if (check.allowed) {
        return {
          exitCode: 0,
          stdout: `ALLOWED — remaining budget after action: ${formatUsdc(check.remainingBudgetAfter)}\n`,
        };
      }
      return {
        exitCode: 1,
        stdout: "",
        stderr: `DENIED [${check.code}] — ${check.reason}\n`,
      };
    }

    return {
      exitCode: 1,
      stdout: "",
      stderr: `Unknown command: ${cmd}\n\n${HELP_TEXT}`,
    };
  } catch (err) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Error: ${err instanceof Error ? err.message : String(err)}\n`,
    };
  }
}
