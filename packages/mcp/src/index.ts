import { Connection, PublicKey } from "@solana/web3.js";
import {
  DEFAULT_PROGRAM_ID,
  DomainMerkleTree,
  OATH_TEMPLATES,
  OathClient,
  deriveActionReceiptPda,
  deriveAgentProfilePda,
  deriveDelegationLinkPda,
  deriveOathPdas,
  instantiateTemplate,
  type ActionType,
  type OathStatus,
} from "@oath-protocol/sdk";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const DEFAULT_RPC = "https://api.devnet.solana.com";

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "oath_inspect",
    description:
      "Fetch and inspect a live on-chain Oath PDA on Solana (status, budget, caps, expiry, recipients, delegation).",
    inputSchema: {
      type: "object",
      properties: {
        oath_pda: { type: "string", description: "Base58 Oath PDA address" },
        rpc_url: { type: "string", description: "Optional Solana RPC URL" },
      },
      required: ["oath_pda"],
    },
  },
  {
    name: "oath_verify_action",
    description:
      "Pre-flight verify whether a proposed agent action satisfies an on-chain Oath's scope, caps, expiry, and optional Merkle domain proof.",
    inputSchema: {
      type: "object",
      properties: {
        oath_pda: { type: "string" },
        action_type: {
          type: "string",
          enum: [
            "Payment",
            "DataRead",
            "ApiCall",
            "TokenTransfer",
            "Signature",
            "MultimodalInput",
          ],
        },
        recipient: { type: "string", description: "Base58 recipient pubkey" },
        amount_usdc: { type: "number", minimum: 0 },
        domain: { type: "string" },
        allowed_domains: { type: "array", items: { type: "string" } },
        rpc_url: { type: "string" },
      },
      required: ["oath_pda", "action_type", "recipient", "amount_usdc"],
    },
  },
  {
    name: "oath_list",
    description:
      "List on-chain Oath accounts on Solana, optionally filtered by user, agent, or status.",
    inputSchema: {
      type: "object",
      properties: {
        user: { type: "string" },
        agent: { type: "string" },
        status: {
          type: "string",
          enum: ["Active", "Revoked", "Slashed", "Fulfilled", "Expired"],
        },
        limit: { type: "number", minimum: 1, maximum: 100 },
        rpc_url: { type: "string" },
      },
    },
  },
  {
    name: "oath_merkle_proof",
    description:
      "Build a sorted-pair SHA-256 domain Merkle root and optional inclusion proof matching programs/oath/src/merkle.rs.",
    inputSchema: {
      type: "object",
      properties: {
        domains: { type: "array", items: { type: "string" }, minItems: 1 },
        prove_domain: { type: "string" },
      },
      required: ["domains"],
    },
  },
  {
    name: "oath_templates",
    description:
      "List built-in Oath policy templates (DeFi, Commerce, Research, Treasury, MCP) or instantiate a specific template by id.",
    inputSchema: {
      type: "object",
      properties: {
        template_id: { type: "string" },
      },
    },
  },
  {
    name: "oath_derive_pda",
    description:
      "Derive deterministic Solana PDAs for Oath, StakeVault, DelegationLink, AgentProfile, and optional ActionReceipt.",
    inputSchema: {
      type: "object",
      properties: {
        user: { type: "string" },
        agent: { type: "string" },
        oath_id: { type: "string" },
        receipt_seq: { type: "number", minimum: 1 },
      },
      required: ["user", "agent", "oath_id"],
    },
  },
];

function textContent(payload: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  defaultRpcUrl: string,
): Promise<unknown> {
  const rpcUrl =
    typeof args.rpc_url === "string" && args.rpc_url.length > 0
      ? args.rpc_url
      : defaultRpcUrl;

  if (name === "oath_templates") {
    if (typeof args.template_id === "string") {
      return textContent(instantiateTemplate(args.template_id));
    }
    return textContent(OATH_TEMPLATES);
  }

  if (name === "oath_merkle_proof") {
    const domains = Array.isArray(args.domains)
      ? args.domains.map(String)
      : [];
    const tree = new DomainMerkleTree(domains);
    const prove =
      typeof args.prove_domain === "string" ? args.prove_domain : undefined;
    const proof = prove ? tree.getProof(prove) : undefined;
    return textContent({
      domains: tree.domains,
      root_hex: tree.rootHex(),
      ...(prove && proof
        ? {
            domain: prove,
            proof_hex: proof.map((p) => Buffer.from(p).toString("hex")),
            verified: DomainMerkleTree.verify(prove, proof, tree.root()),
          }
        : {}),
    });
  }

  if (name === "oath_derive_pda") {
    const user = new PublicKey(String(args.user));
    const agent = new PublicKey(String(args.agent));
    const oathId = BigInt(String(args.oath_id));
    const { oath, vault } = deriveOathPdas(
      user,
      agent,
      oathId,
      DEFAULT_PROGRAM_ID,
    );
    const [delegation] = deriveDelegationLinkPda(oath, DEFAULT_PROGRAM_ID);
    const [agentProfile] = deriveAgentProfilePda(agent, DEFAULT_PROGRAM_ID);
    const receipt =
      typeof args.receipt_seq === "number"
        ? deriveActionReceiptPda(oath, args.receipt_seq, DEFAULT_PROGRAM_ID)[0].toBase58()
        : undefined;
    return textContent({
      program_id: DEFAULT_PROGRAM_ID.toBase58(),
      oath_pda: oath.toBase58(),
      stake_vault_pda: vault.toBase58(),
      delegation_link_pda: delegation.toBase58(),
      agent_profile_pda: agentProfile.toBase58(),
      ...(receipt ? { action_receipt_pda: receipt } : {}),
    });
  }

  const client = new OathClient({
    connection: new Connection(rpcUrl, "confirmed"),
  });

  if (name === "oath_inspect") {
    const pk = new PublicKey(String(args.oath_pda));
    const oath = await client.fetchOath(pk);
    if (!oath) {
      return textContent({ found: false, oath_pda: pk.toBase58() });
    }
    const link = await client.fetchDelegationLink(pk).catch(() => null);
    return textContent({
      found: true,
      oath_pda: oath.oathPda.toBase58(),
      status: oath.status,
      oath_id: oath.oathId.toString(),
      purpose: oath.purposeUri,
      user: oath.user.toBase58(),
      agent: oath.agent.toBase58(),
      spent_usdc: Number(oath.spent) / 1e6,
      spend_cap_usdc: Number(oath.spendCap) / 1e6,
      per_tx_cap_usdc: Number(oath.perTxCap) / 1e6,
      stake_sol: Number(oath.stakeAmount) / 1e9,
      action_count: oath.actionCount,
      allowed_action_types: oath.allowedActionTypes,
      allowed_recipients: oath.allowedRecipients.map((r) => r.toBase58()),
      expiry_iso: new Date(oath.expiry * 1000).toISOString(),
      delegation: link
        ? { parent_oath: link.parentOath.toBase58(), depth: link.depth }
        : null,
    });
  }

  if (name === "oath_verify_action") {
    const pk = new PublicKey(String(args.oath_pda));
    const actionType = String(args.action_type) as ActionType;
    const recipient = String(args.recipient);
    const amountMicro = BigInt(Math.round(Number(args.amount_usdc) * 1_000_000));
    const domain = typeof args.domain === "string" ? args.domain : undefined;
    const allowedDomains = Array.isArray(args.allowed_domains)
      ? args.allowed_domains.map(String)
      : undefined;
    const merkleProof =
      domain && allowedDomains && allowedDomains.length > 0
        ? new DomainMerkleTree(allowedDomains).getProof(domain)
        : undefined;

    const { check } = await client.verifyOnChain(pk, {
      actionType,
      recipient,
      amount: amountMicro,
      domain,
      merkleProof,
    });

    return textContent(
      check.allowed
        ? {
            allowed: true,
            remaining_budget_usdc: Number(check.remainingBudgetAfter) / 1e6,
          }
        : check,
    );
  }

  if (name === "oath_list") {
    let oaths = await client.fetchAllOaths();
    if (typeof args.user === "string") {
      oaths = oaths.filter((o) => o.user.toBase58() === args.user);
    }
    if (typeof args.agent === "string") {
      oaths = oaths.filter((o) => o.agent.toBase58() === args.agent);
    }
    if (typeof args.status === "string") {
      oaths = oaths.filter((o) => o.status === (args.status as OathStatus));
    }
    const limit = typeof args.limit === "number" ? args.limit : 20;
    return textContent(
      oaths.slice(0, Math.max(1, limit)).map((o) => ({
        oath_pda: o.oathPda.toBase58(),
        status: o.status,
        purpose: o.purposeUri,
        spent_usdc: Number(o.spent) / 1e6,
        spend_cap_usdc: Number(o.spendCap) / 1e6,
        stake_sol: Number(o.stakeAmount) / 1e9,
      })),
    );
  }

  throw new Error(`Unknown tool: ${name}`);
}

export async function handleJsonRpcMessage(
  msg: JsonRpcRequest,
  options: { rpcUrl?: string } = {},
): Promise<JsonRpcResponse | null> {
  const id = msg.id ?? null;

  // Notifications have no id and expect no response.
  if (msg.method === "notifications/initialized" || msg.id === undefined) {
    return null;
  }

  try {
    if (msg.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "@oath-protocol/mcp", version: "0.2.0" },
        },
      };
    }

    if (msg.method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (msg.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (msg.method === "tools/call") {
      const params = msg.params ?? {};
      const toolName = String(params.name ?? "");
      const toolArgs =
        params.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};
      const result = await callTool(
        toolName,
        toolArgs,
        options.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_RPC,
      );
      return { jsonrpc: "2.0", id, result };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
