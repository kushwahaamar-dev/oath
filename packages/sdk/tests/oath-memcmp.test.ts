import anchor, { type Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { createRequire } from "node:module";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_PROGRAM_ID, OathClient } from "../src/index.js";

const require = createRequire(import.meta.url);
const idl = { ...(require("../src/idl/oath.json") as Idl), address: DEFAULT_PROGRAM_ID.toBase58() };
const coder = new anchor.BorshAccountsCoder(idl);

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
    oath_id: new anchor.BN(i),
    purpose_hash: Array(32).fill(1),
    // Vary the variable-length fields so the offsets are shown not to depend on them.
    purpose_uri: "ipfs://" + "x".repeat(i % 40),
    spend_cap: new anchor.BN(1_000_000_000),
    spent: new anchor.BN(0),
    per_tx_cap: new anchor.BN(100_000_000),
    stake_amount: new anchor.BN(10_000_000),
    stake_vault: k(),
    allowed_action_types: i % 2 ? [{ Payment: {} }] : [{ Payment: {} }, { ApiCall: {} }],
    allowed_recipients: Array.from({ length: i % 4 }, k),
    allowed_domains_hash: Array(32).fill(2),
    expiry: new anchor.BN(2_000_000_000),
    created_at: new anchor.BN(1_700_000_000 + ((i * 7919) % 1000)),
    status: { Active: {} },
    action_count: 0,
    bump: 255,
    vault_bump: 254,
  });
  return { pubkey: Keypair.generate().publicKey.toBase58(), data };
}

describe("fetchOathsByAgent / fetchOathsByUser memcmp equivalence", () => {
  const users = Array.from({ length: 4 }, () => Keypair.generate().publicKey);
  const agents = Array.from({ length: 6 }, () => Keypair.generate().publicKey);
  const unknown = Keypair.generate().publicKey;
  let rows: Row[];
  let server: Server | undefined;
  let requests: any[];

  beforeAll(async () => {
    // agents[0] has many oaths, agents[1..4] a few, agents[5] none.
    const built: Promise<Row>[] = [];
    for (let i = 0; i < 90; i++) {
      const agent = i < 60 ? agents[0]! : agents[1 + (i % 4)]!;
      built.push(encodeOath(users[i % 4]!, agent, i));
    }
    rows = await Promise.all(built);
  });

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  async function client(opts: { fail?: boolean } = {}): Promise<OathClient> {
    requests = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const j = JSON.parse(body);
        requests.push(j);
        res.setHeader("content-type", "application/json");
        if (opts.fail) {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, error: { code: -32010, message: "gPA disabled" } }));
          return;
        }
        let result: unknown = null;
        if (j.method === "getProgramAccounts") {
          let matched = rows;
          for (const f of j.params[1].filters ?? []) {
            if (f.dataSize !== undefined) matched = matched.filter((r) => r.data.length === f.dataSize);
            if (f.memcmp) {
              const want = base58Decode(f.memcmp.bytes);
              matched = matched.filter((r) =>
                r.data.subarray(f.memcmp.offset, f.memcmp.offset + want.length).equals(want),
              );
            }
          }
          result = matched.map((r) => ({
            pubkey: r.pubkey,
            account: {
              data: [r.data.toString("base64"), "base64"],
              executable: false,
              lamports: 1,
              owner: DEFAULT_PROGRAM_ID.toBase58(),
              rentEpoch: 0,
              space: r.data.length,
            },
          }));
        }
        res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return new OathClient({ connection: new Connection(url, "confirmed") });
  }

  const key = (o: { oathPda: PublicKey }) => o.oathPda.toBase58();

  it("by agent matches filtering the full list, for many / few / zero matches", async () => {
    const c = await client();
    const all = await c.fetchAllOaths();
    expect(all).toHaveLength(rows.length);
    const counts: number[] = [];
    for (const agent of [...agents, unknown]) {
      const got = await c.fetchOathsByAgent(agent);
      const want = all.filter((o) => o.agent.equals(agent));
      expect(got.map(key)).toEqual(want.map(key));
      expect(got).toEqual(want);
      counts.push(got.length);
    }
    expect(counts[0]).toBe(60);
    expect(counts[5]).toBe(0);
    expect(counts[6]).toBe(0);
  });

  it("by user matches filtering the full list", async () => {
    const c = await client();
    const all = await c.fetchAllOaths();
    for (const user of [...users, unknown]) {
      const got = await c.fetchOathsByUser(user);
      expect(got).toEqual(all.filter((o) => o.user.equals(user)));
    }
  });

  it("sends memcmp filters at the agent and user byte offsets", async () => {
    const c = await client();
    await c.fetchOathsByAgent(agents[0]!);
    await c.fetchOathsByUser(users[0]!);
    const filters = requests
      .filter((r) => r.method === "getProgramAccounts")
      .map((r) => r.params[1].filters.filter((f: any) => f.memcmp.offset !== 0));
    expect(filters[0]).toEqual([{ memcmp: { offset: 40, bytes: agents[0]!.toBase58(), encoding: "base58" } }]);
    expect(filters[1]).toEqual([{ memcmp: { offset: 8, bytes: users[0]!.toBase58(), encoding: "base58" } }]);
  });

  it("still rejects when the RPC refuses getProgramAccounts", async () => {
    const c = await client({ fail: true });
    await expect(c.fetchAllOaths()).rejects.toThrow();
    await expect(c.fetchOathsByAgent(agents[0]!)).rejects.toThrow();
    await expect(c.fetchOathsByUser(users[0]!)).rejects.toThrow();
  });
});
