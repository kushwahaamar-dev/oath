import {
  type ActionIntent,
  type OathAccountView,
  type OathGuardTransport,
  OathViolationError,
  usdc,
  withOathGuard,
} from "@oath-protocol/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { World } from "../../../tests/program/world.js";

let w: World;
let calls: string[];
let recorded: ActionIntent[];
let view: OathAccountView | null;
let oathPda: PublicKey;
let failRecording: string | undefined;

const transport = (): OathGuardTransport => ({
  fetchOath: async () => {
    calls.push("fetch");
    return view;
  },
  recordAction: async ({ intent }) => {
    calls.push("record");
    if (failRecording) throw new Error(failRecording);
    recorded.push(intent);
    return "signature";
  },
});

beforeEach(async () => {
  w = await World.start();
  const oath = await w.fundedOath({ actionTypes: ["Payment", "ApiCall"] });
  view = await w.oath(oath);
  oathPda = oath;
  calls = [];
  recorded = [];
  failRecording = undefined;
});

const guarded = (
  extra: Partial<Parameters<typeof withOathGuard<number, string>>[0]> = {},
) =>
  withOathGuard<number, string>({
    transport: transport(),
    oathPda,
    extractIntent: (dollars) => ({
      actionType: "Payment",
      recipient: w.shop,
      amount: usdc(dollars),
    }),
    toolFn: async (dollars, signature) => {
      calls.push("tool");
      return `paid ${dollars} in ${signature}`;
    },
    ...extra,
  });

describe("withOathGuard", () => {
  it("checks, records, and only then runs the tool", async () => {
    const result = await guarded()(2);
    expect(result).toEqual({
      output: "paid 2 in signature",
      signature: "signature",
      oathPda: oathPda.toBase58(),
    });
    expect(calls).toEqual(["fetch", "record", "tool"]);
    expect(recorded).toHaveLength(1);
  });

  it("does not run the tool or record anything for an action the oath forbids", async () => {
    const failure = await guarded()(6).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(OathViolationError);
    expect(failure).toMatchObject({
      code: "PerTxCapExceeded",
      name: "OathViolationError",
    });
    expect((failure as OathViolationError).intent?.amount).toBe(usdc(6));
    expect(calls).toEqual(["fetch"]);
  });

  it("refuses when the oath cannot be found", async () => {
    view = null;
    await expect(guarded()(1)).rejects.toMatchObject({ code: "OathNotActive" });
    expect(calls).toEqual(["fetch"]);
  });

  it("refuses an oath that has ended, even one the chain still calls active", async () => {
    view = { ...view!, expiry: 1 };
    await expect(guarded()(1)).rejects.toMatchObject({ code: "OathExpired" });
    expect(calls).not.toContain("tool");
  });

  it("names the program's error when the chain refuses to record", async () => {
    failRecording = "Error Code: SpendCapExceeded. Error Number: 6003.";
    await expect(guarded()(1)).rejects.toMatchObject({
      code: "SpendCapExceeded",
      message: expect.stringContaining("The program refused the action"),
    });
    expect(calls).toEqual(["fetch", "record"]);
  });

  it("does not run the tool when the chain cannot be reached", async () => {
    failRecording = "fetch failed";
    await expect(guarded()(1)).rejects.toMatchObject({ code: "UnknownError" });
    expect(calls).not.toContain("tool");
  });

  it("refuses an action it cannot read, without touching the chain", async () => {
    const failure = await guarded({
      extractIntent: () => {
        throw new Error("no amount");
      },
    })(1).catch((e: unknown) => e);
    expect(failure).toMatchObject({
      code: "UnknownError",
      message: "Could not read the action: no amount",
    });
    expect((failure as OathViolationError).intent).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("can skip its own check and leave the decision to the program", async () => {
    await guarded({ skipPreflightCheck: true })(6);
    expect(calls).toEqual(["record", "tool"]);
  });

  it("records the action even when the tool then fails", async () => {
    const run = guarded({
      toolFn: async () => {
        throw new Error("tool broke");
      },
    });
    await expect(run(1)).rejects.toThrow("tool broke");
    expect(recorded).toHaveLength(1);
  });

  it("checks the recipient as an address or as text", async () => {
    const stranger = Keypair.generate().publicKey;
    const run = guarded({
      extractIntent: () => ({
        actionType: "Payment",
        recipient: stranger.toBase58(),
        amount: 1n,
      }),
    });
    await expect(run(1)).rejects.toMatchObject({ code: "RecipientNotAllowed" });
  });
});
