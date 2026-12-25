import {
  type ActionIntent,
  checkPayment,
  formatTime,
  isLive,
  loadSpending,
  PaymentRefused,
  payFromPurse,
  refusalMessage,
  spendable,
  usdc,
  verifyActionScope,
} from "@oath-protocol/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { World } from "../../../tests/program/world.js";

let w: World;
let oath: PublicKey;
beforeEach(async () => {
  w = await World.start();
  oath = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
});

const spending = () => loadSpending(w.client, oath, w.now);
const pay = (
  amount: bigint,
  over: { recipient?: PublicKey; domain?: string } = {},
) => ({
  recipient: w.shop,
  amount,
  ...over,
});

describe("loadSpending and spendable", () => {
  it("says what can be spent: the least of the budget left, the purse and the approval", async () => {
    expect(spendable(await spending())).toBe(usdc(20));
    await w.pay(oath, usdc(5));
    expect(spendable(await spending())).toBe(usdc(15));
    await w.fund(oath, 0n, usdc(4));
    expect(spendable(await spending())).toBe(usdc(4));
  });

  it("says nothing can be spent once the oath has ended or has no purse", async () => {
    w.advance(2 * 86_400);
    const late = await loadSpending(w.client, oath, w.now);
    expect(isLive(late)).toBe(false);
    expect(spendable(late)).toBe(0n);
  });

  it("reads the whole chain above a sub-oath, and its root's purse", async () => {
    const helper = w.wallet();
    const { ix, oath: child } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: oath,
      oathId: w.newId(),
      terms: w.terms({ spendCap: usdc(8), perTxCap: usdc(2) }),
    });
    await w.client.send([ix], [w.agent, helper]);
    const s = await loadSpending(w.client, child, w.now);
    expect(s.above.map((o) => o.oathPda.toBase58())).toEqual([oath.toBase58()]);
    expect(s.purse?.balance).toBe(usdc(20));
    expect(spendable(s)).toBe(usdc(8));
    expect(checkPayment(s, pay(usdc(1)))).toEqual({
      allowed: true,
      remaining: usdc(7),
    });

    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    const isStopped = async () => {
      const stopped = await loadSpending(w.client, child, w.now);
      expect(isLive(stopped)).toBe(false);
      expect(spendable(stopped)).toBe(0n);
      expect(checkPayment(stopped, pay(usdc(1)))).toMatchObject({
        allowed: false,
        code: "ParentOathInactive",
      });
      return stopped.above.length;
    };
    expect(await isStopped()).toBe(1);

    // Closing it for good leaves nothing above to read.
    w.advance(2 * 3600 + 1);
    await w.client.send(
      [await w.client.buildCloseOathIx(await w.oath(oath))],
      [w.user],
    );
    expect(await isStopped()).toBe(0);
  });

  it("says in a sentence when there is no such oath", async () => {
    await expect(loadSpending(w.client, w.shop)).rejects.toThrow(
      /There is no oath at/,
    );
  });
});

describe("checkPayment", () => {
  it("allows what the program would, and says what is left", async () => {
    expect(checkPayment(await spending(), pay(usdc(5)))).toEqual({
      allowed: true,
      remaining: usdc(15),
    });
  });

  it.each([
    [
      () => pay(usdc(6)),
      "PerTxCapExceeded",
      "$6.00 is more than $5.00 per payment.",
    ],
    [
      () => ({ ...pay(usdc(1)), recipient: w.thief }),
      "RecipientNotAllowed",
      /is not one of the recipients/,
    ],
    [() => pay(0n), "ZeroAmount", "The amount has to be more than zero."],
  ])("explains a refusal in dollars: %#", async (payment, code, message) => {
    const verdict = checkPayment(await spending(), payment());
    expect(verdict).toMatchObject({ allowed: false, code });
    if (verdict.allowed) throw new Error("expected a refusal");
    expect(verdict.message).toMatch(
      message instanceof RegExp
        ? message
        : new RegExp(`^${message.replace(/[$.]/g, "\\$&")}$`),
    );
  });

  it("explains the total running out", async () => {
    for (let i = 0; i < 3; i++) await w.pay(oath, usdc(5));
    const verdict = checkPayment(await spending(), pay(usdc(5.5)));
    expect(verdict).toMatchObject({ allowed: false, code: "PerTxCapExceeded" });
    const next = checkPayment(await spending(), pay(usdc(5)));
    expect(next).toEqual({ allowed: true, remaining: 0n });
    await w.pay(oath, usdc(5));
    expect(checkPayment(await spending(), pay(usdc(1)))).toMatchObject({
      allowed: false,
      message:
        "$1.00 would take the total to $21.00, over the $20.00 limit ($20.00 already spent).",
    });
  });

  it("looks at the purse as well as the oath", async () => {
    const small = await w.createOath();
    await w.fund(small, usdc(3));
    const s = await loadSpending(w.client, small, w.now);
    expect(checkPayment(s, pay(usdc(4)))).toMatchObject({
      allowed: false,
      code: "PurseNotApproved",
    });
    await w.fund(small, 0n, usdc(10));
    expect(
      checkPayment(await loadSpending(w.client, small, w.now), pay(usdc(4))),
    ).toMatchObject({
      allowed: false,
      code: "PurseTooLow",
    });
    const none = await w.createOath();
    expect(
      checkPayment(await loadSpending(w.client, none, w.now), pay(usdc(1))),
    ).toMatchObject({
      allowed: false,
      code: "PurseNotApproved",
    });
  });

  it("asks a website-limited oath for a website on its list, and the list to prove it", async () => {
    const limited = await w.createOath({
      websites: ["a.example", "b.example"],
    });
    await w.fund(limited, usdc(10));
    const s = await loadSpending(w.client, limited, w.now);
    const sites = ["a.example", "b.example"];
    expect(
      checkPayment(s, pay(usdc(1), { domain: "a.example" }), sites).allowed,
    ).toBe(true);
    expect(
      checkPayment(s, pay(usdc(1), { domain: "A.Example" }), sites).allowed,
    ).toBe(true);
    for (const attempt of [
      checkPayment(s, pay(usdc(1), { domain: "evil.example" }), sites),
      checkPayment(s, pay(usdc(1)), sites),
      checkPayment(s, pay(usdc(1), { domain: "a.example" })),
    ]) {
      expect(attempt).toMatchObject({
        allowed: false,
        code: "InvalidDomainProof",
      });
    }
  });
});

describe("refusalMessage", () => {
  it("has a sentence for every code the SDK itself produces, and the program's own words for the rest", async () => {
    const { oath: view } = await spending();
    const payment = pay(usdc(1));
    expect(refusalMessage("OathExpired", view, payment)).toMatch(
      /^The oath ended on 2027-/,
    );
    expect(
      refusalMessage("OathNotActive", { ...view, status: "Revoked" }, payment),
    ).toBe("The oath is revoked, not active.");
    expect(refusalMessage("StakeBelowMinimum", view, payment)).toBe(
      "Stake amount is below the protocol minimum.",
    );
  });
});

describe("payFromPurse", () => {
  const as = (signer = w.agent) => ({ client: w.client, agent: signer });

  it("pays, and the money arrives", async () => {
    const { signature } = await payFromPurse({
      ...as(),
      spending: await spending(),
      payment: pay(usdc(2)),
    });
    expect(signature).toBeTruthy();
    expect(await w.dollars(w.shop)).toBe(usdc(2));
  });

  it("turns away what the oath forbids, before sending anything", async () => {
    const failure = await payFromPurse({
      ...as(),
      spending: await spending(),
      payment: pay(usdc(6)),
    }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(PaymentRefused);
    expect(failure).toMatchObject({ code: "PerTxCapExceeded", by: "check" });
    expect(await w.dollars(w.shop)).toBe(0n);
    expect((await w.oath(oath)).actionCount).toBe(0);
  });

  it("lets the program decide when the check is skipped, and names its refusal", async () => {
    const failure = await payFromPurse({
      ...as(),
      spending: await spending(),
      payment: pay(usdc(6)),
      skipCheck: true,
    }).catch((e: unknown) => e);
    expect(failure).toMatchObject({
      code: "PerTxCapExceeded",
      by: "program",
      message: "$6.00 is more than $5.00 per payment.",
    });
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("does not let anyone but the agent pay", async () => {
    const stranger = w.wallet();
    const failure = await payFromPurse({
      ...as(stranger),
      spending: await spending(),
      payment: pay(usdc(1)),
      skipCheck: true,
    }).catch((e: unknown) => e);
    expect(failure).toMatchObject({
      code: "UnauthorizedSigner",
      by: "program",
    });
  });

  it("says so when the recipient has no account for the money", async () => {
    const nobody = Keypair.generate().publicKey;
    await expect(
      payFromPurse({
        ...as(),
        spending: await spending(),
        payment: pay(usdc(1), { recipient: nobody }),
        skipCheck: true,
      }),
    ).rejects.toThrow(/has no account for this money yet/);
  });
});

describe("verifyActionScope", () => {
  it("agrees with the program on every refusal the SDK can name", async () => {
    const { oath: view } = await spending();
    const base: ActionIntent = {
      actionType: "Payment",
      recipient: w.shop,
      amount: usdc(1),
    };
    const check = (over: Partial<ActionIntent>, now = w.now) =>
      verifyActionScope(view, { ...base, ...over }, now);
    expect(check({}).allowed).toBe(true);
    expect(check({ amount: usdc(6) })).toMatchObject({
      code: "PerTxCapExceeded",
    });
    expect(check({ amount: 0n })).toMatchObject({ code: "ZeroAmount" });
    expect(check({ amount: -1n })).toMatchObject({ code: "ZeroAmount" });
    expect(check({ actionType: "ApiCall" })).toMatchObject({
      code: "UnauthorizedActionType",
    });
    expect(check({ recipient: w.thief })).toMatchObject({
      code: "RecipientNotAllowed",
    });
    expect(check({ recipient: "not an address" })).toMatchObject({
      code: "RecipientNotAllowed",
    });
    expect(check({}, view.expiry)).toMatchObject({ code: "OathExpired" });
    expect(check({}, view.expiry - 1).allowed).toBe(true);
    expect(
      verifyActionScope({ ...view, status: "Revoked" }, base, w.now),
    ).toMatchObject({ code: "OathNotActive" });
    expect(
      verifyActionScope({ ...view, spent: usdc(19.5) }, base, w.now),
    ).toMatchObject({ code: "SpendCapExceeded" });
    expect(check({ domain: "x".repeat(254) })).toMatchObject({
      code: "DomainTooLong",
    });
    expect(
      check({
        domain: "a",
        merkleProof: Array(17).fill(new Uint8Array(32)),
      } as never),
    ).toMatchObject({ code: "MerkleProofTooDeep" });
  });
});

describe("formatTime", () => {
  it("shows a date to the minute", () => {
    expect(formatTime(1_800_000_000)).toBe("2027-01-15 08:00 UTC");
  });
});
