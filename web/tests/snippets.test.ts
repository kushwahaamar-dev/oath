import { usdc } from "@oath-protocol/sdk";
import { describe, expect, it } from "vitest";

import { World } from "../../tests/program/world";
import { endOath } from "../snippets/end-oath";
import { openOath } from "../snippets/open-oath";
import { pay } from "../snippets/agent-pay";
import { payingFetch } from "../snippets/agent-fetch";
import { oathAwareScheme } from "../snippets/shop";
import { sandboxShopSigner } from "@oath-protocol/sandbox";

describe("the snippets in the docs", () => {
  it("open an oath, pay from it, and end it with the money back", async () => {
    const w = await World.start();
    // `hours` counts from the real clock, so the sandbox must agree with it.
    w.setTime(Math.floor(Date.now() / 1000));
    await w.give(w.user.publicKey, usdc(20));
    const start = await w.dollars(w.user.publicKey);

    const oath = await openOath(w.connection, w.user, w.agent, w.usd, w.shop);
    const purse = (await w.client.fetchPurse(w.user.publicKey, oath))!;
    expect(purse.balance).toBe(usdc(20));

    // The agent holds only its stake: the fee payer covers the network fee.
    await pay(w.connection, w.agent, w.bank, oath, w.user.publicKey, w.shop);
    expect(await w.dollars(w.shop)).toBe(usdc("2.50"));

    await endOath(w.connection, w.user, w.agent.publicKey, oath);
    expect(await w.dollars(w.user.publicKey)).toBe(start - usdc("2.50"));
    expect((await w.oath(oath)).status).toBe("Revoked");
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toBeNull();
  });

  it("build a paying fetch and a shop scheme", async () => {
    const w = await World.start();
    expect(typeof payingFetch(w.connection, w.agent, w.shop)).toBe("function");
    const scheme = oathAwareScheme(sandboxShopSigner(w.connection, w.bank));
    expect(scheme.scheme).toBe("exact");
  });
});
