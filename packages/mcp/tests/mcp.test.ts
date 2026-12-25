import { Keypair } from "@solana/web3.js";
import {
  deriveActionReceiptPda,
  deriveOathPdas,
} from "@oath-protocol/sdk";
import { describe, expect, it } from "vitest";

import { MCP_TOOLS, handleJsonRpcMessage } from "../src/index.js";

describe("@oath-protocol/mcp", () => {
  it("handles initialize and tools/list JSON-RPC handshake", async () => {
    const init = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
    });
    expect(init?.result).toMatchObject({
      serverInfo: { name: "@oath-protocol/mcp" },
    });

    const list = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (list?.result as { tools: typeof MCP_TOOLS }).tools;
    expect(tools.length).toBe(6);
    expect(tools.map((t) => t.name)).toContain("oath_verify_action");
  });

  it("executes oath_merkle_proof, oath_templates, and oath_derive_pda tools", async () => {
    const merkleRes = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "oath_merkle_proof",
        arguments: {
          domains: ["api.jup.ag", "x402.oath.fi"],
          prove_domain: "api.jup.ag",
        },
      },
    });
    const merkleText = (
      merkleRes?.result as { content: Array<{ text: string }> }
    ).content[0]!.text;
    expect(JSON.parse(merkleText)).toMatchObject({ verified: true });

    const tplRes = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "oath_templates",
        arguments: { template_id: "defi-swap-guard" },
      },
    });
    const tplText = (tplRes?.result as { content: Array<{ text: string }> })
      .content[0]!.text;
    expect(JSON.parse(tplText)).toMatchObject({ id: "defi-swap-guard" });

    const pdaUser = Keypair.generate().publicKey;
    const pdaAgent = Keypair.generate().publicKey;
    const pdaRes = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "oath_derive_pda",
        arguments: {
          user: pdaUser.toBase58(),
          agent: pdaAgent.toBase58(),
          oath_id: "99",
          receipt_seq: 1,
        },
      },
    });
    const pdaText = (pdaRes?.result as { content: Array<{ text: string }> })
      .content[0]!.text;
    const parsedPda = JSON.parse(pdaText) as Record<string, string>;
    const { oath } = deriveOathPdas(pdaUser, pdaAgent, 99n);
    expect(parsedPda.oath_pda).toBe(oath.toBase58());
    expect(parsedPda.action_receipt_pda).toBe(
      deriveActionReceiptPda(oath, 1)[0].toBase58(),
    );
  });
});
