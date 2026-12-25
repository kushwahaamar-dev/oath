import type { Connection } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { patient, waitForTransaction } from "../src/connection.js";

/** A node that gives these answers in turn, then the last one for ever. */
function node(...answers: [status: number, retryAfter?: string][]) {
  let asked = 0;
  const ask = (async () => {
    const [status, wait] = answers[Math.min(asked++, answers.length - 1)]!;
    return new Response(null, {
      status,
      headers: wait ? { "retry-after": wait } : {},
    });
  }) as typeof fetch;
  return { ask, asked: () => asked };
}

describe("patient", () => {
  it("waits as long as a busy node asks, then asks again", async () => {
    const busy = node([429, "0.2"], [429, "0.2"], [200]);
    const started = Date.now();
    const answer = await patient(busy.ask)("http://node.test");
    expect(answer.status).toBe(200);
    expect(busy.asked()).toBe(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(390);
  });

  it("hands back the refusal when waiting would take too long", async () => {
    const busy = node([429, "10"]);
    const answer = await patient(busy.ask, 1000)("http://node.test");
    expect(answer.status).toBe(429);
    expect(busy.asked()).toBe(1);
  });

  it("leaves every other answer alone", async () => {
    const broken = node([500]);
    expect((await patient(broken.ask)("http://node.test")).status).toBe(500);
    expect(broken.asked()).toBe(1);
  });
});

describe("waitForTransaction", () => {
  const chain = (over: object) =>
    ({ getBlockHeight: async () => 100, ...over }) as unknown as Connection;
  const says = (...statuses: (object | null)[]) => {
    let asked = 0;
    return async () => ({
      context: { slot: 0 },
      value: [statuses[Math.min(asked++, statuses.length - 1)]],
    });
  };

  it("does not take a transaction for done before it is confirmed", async () => {
    const connection = chain({
      getSignatureStatuses: says(
        null,
        { confirmationStatus: "processed", err: null },
        { confirmationStatus: "confirmed", err: null },
      ),
    });
    expect(await waitForTransaction(connection, "sig", 200)).toMatchObject({
      confirmationStatus: "confirmed",
    });
  });

  it("gives null once the transaction is too old to land", async () => {
    const connection = chain({ getSignatureStatuses: says(null) });
    expect(await waitForTransaction(connection, "sig", 99)).toBeNull();
  }, 10_000);

  it("fails where the caller can catch it when the node fails", async () => {
    const connection = chain({
      getSignatureStatuses: async () => {
        throw new Error("429 Too Many Requests");
      },
    });
    await expect(waitForTransaction(connection, "sig", 200)).rejects.toThrow(
      /429/,
    );
  });
});
