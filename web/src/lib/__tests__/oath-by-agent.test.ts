import { AnchorProvider, BN, BorshAccountsCoder, Program, type Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { OATH_IDL } from "@/lib/solana/idl";

const state = vi.hoisted(() => ({ connection: undefined as unknown, program: undefined as unknown }));

vi.mock("@/lib/solana/client", () => ({
  getConnection: () => state.connection,
  getOathProgram: () => state.program,
  programId: () => new PublicKey((OATH_IDL as unknown as { address: string }).address),
}));

import { fetchAllOathViews, fetchOathViewsByAgent } from "@/lib/solana/oath";

const programAddress = (OATH_IDL as unknown as { address: string }).address;
const coder = new BorshAccountsCoder(OATH_IDL as unknown as Idl);
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// Independent base58 decoder so the mock does not lean on the code under test.
function base58Decode(s: string): Buffer {
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = ALPHABET.indexOf(ch);
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i]! * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return Buffer.from(bytes.reverse());
}

interface Row {
  pubkey: string;
  data: Buffer;
}

async function encodeOath(user: PublicKey, agent: PublicKey, i: number): Promise<Row> {
  const k = () => Keypair.generate().publicKey;
  const data = await coder.encode("Oath", {
    user,
    agent,
    oath_id: new BN(i),
    purpose_hash: Array(32).fill(1),
    purpose_uri: "ipfs://" + "x".repeat(i % 40),
    spend_cap: new BN(1_000_000_000),
    spent: new BN(0),
    per_tx_cap: new BN(100_000_000),
    stake_amount: new BN(10_000_000),
    stake_vault: k(),
    allowed_action_types: i % 2 ? [{ Payment: {} }] : [{ Payment: {} }, { ApiCall: {} }],
    allowed_recipients: Array.from({ length: i % 4 }, k),
    allowed_domains_hash: Array(32).fill(2),
    expiry: new BN(2_000_000_000),
    created_at: new BN(1_700_000_000 + ((i * 7919) % 1000)),
    status: { Active: {} },
    action_count: 0,
    bump: 255,
    vault_bump: 254,
  });
  return { pubkey: Keypair.generate().publicKey.toBase58(), data };
}

describe("fetchOathViewsByAgent", () => {
  const agents = Array.from({ length: 4 }, () => Keypair.generate().publicKey);
  const stranger = Keypair.generate().publicKey;
  let rows: Row[];
  let server: Server | undefined;

  beforeAll(async () => {
    // agents[0] has many oaths, agents[1] and agents[2] a few, agents[3] none.
    const user = Keypair.generate().publicKey;
    rows = await Promise.all(
      Array.from({ length: 70 }, (_, i) =>
        encodeOath(user, i < 50 ? agents[0]! : agents[1 + (i % 2)]!, i),
      ),
    );
  });

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  async function mockRpc(fail = false): Promise<void> {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const j = JSON.parse(body);
        res.setHeader("content-type", "application/json");
        if (fail) {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, error: { code: -32010, message: "gPA disabled" } }));
          return;
        }
        let matched = rows;
        for (const f of j.params[1]?.filters ?? []) {
          if (f.dataSize !== undefined) matched = matched.filter((r) => r.data.length === f.dataSize);
          if (f.memcmp) {
            const want = base58Decode(f.memcmp.bytes);
            matched = matched.filter((r) =>
              r.data.subarray(f.memcmp.offset, f.memcmp.offset + want.length).equals(want),
            );
          }
        }
        const result = matched.map((r) => ({
          pubkey: r.pubkey,
          account: {
            data: [r.data.toString("base64"), "base64"],
            executable: false,
            lamports: 1,
            owner: programAddress,
            rentEpoch: 0,
            space: r.data.length,
          },
        }));
        res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const connection = new Connection(url, "confirmed");
    const provider = new AnchorProvider(
      connection,
      {
        publicKey: PublicKey.default,
        signTransaction: async (t) => t,
        signAllTransactions: async (t) => t,
      },
      {},
    );
    state.connection = connection;
    state.program = new Program(OATH_IDL as unknown as Idl, provider);
  }

  it("matches filtering the full list for many, few and zero oaths", async () => {
    await mockRpc();
    const all = await fetchAllOathViews();
    expect(all).toHaveLength(rows.length);
    const counts: number[] = [];
    for (const agent of [...agents, stranger]) {
      const got = await fetchOathViewsByAgent(agent);
      expect(got).toEqual(all.filter((o) => o.agent_pubkey === agent.toBase58()));
      counts.push(got.length);
    }
    expect(counts).toEqual([50, 10, 10, 0, 0]);
  });

  it("still rejects when the RPC refuses getProgramAccounts", async () => {
    await mockRpc(true);
    await expect(fetchAllOathViews()).rejects.toThrow();
    await expect(fetchOathViewsByAgent(agents[0]!)).rejects.toThrow();
  });
});
