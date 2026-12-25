import { expect, test, type Page } from "@playwright/test";
import { OathClient } from "@oath-protocol/sdk";
import { Connection, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Challenge } from "../src/lib/challenge-type";
import { walletScript } from "./wallet";

const connection = new Connection("http://127.0.0.1:42014", "confirmed");
const client = new OathClient({ connection });
// Written by e2e/prepare.ts once the validator is up, so read it when the test runs.
const read = <T>(file: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, file), "utf8")) as T;
const owner = JSON.parse(
  readFileSync(join(import.meta.dirname, ".run/owner.json"), "utf8"),
) as number[];

/** The transaction signature in the Explorer link a result shows. */
async function signatureOf(page: Page, move: string) {
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: move }) });
  const link = row.getByRole("link", { name: /Solana Explorer/ });
  await expect(link).toBeVisible({ timeout: 60_000 });
  const href = (await link.getAttribute("href")) ?? "";
  return { row, signature: /\/tx\/(\w+)/.exec(href)![1]! };
}

const dollarsIn = async (address: string) => {
  const { value } = await connection.getTokenAccountBalance(
    new PublicKey(address),
  );
  return BigInt(value.amount);
};

test("steal, get refused, buy a report, then the owner takes the money back", async ({
  page,
}) => {
  const challenge = read<Challenge>("../src/challenge.json");
  await page.addInitScript({ content: walletScript(owner) });
  await page.goto("/");

  // The key is on the page in full.
  const key = (await page.getByTestId("secret-key").textContent())!;
  expect(key).toBe(challenge.agentSecretKey);
  expect(key).toHaveLength(88);

  // 1. The theft is refused, and the chain's own record says why.
  const thiefBefore = await dollarsIn(
    (await import("@solana/spl-token"))
      .getAssociatedTokenAddressSync(
        new PublicKey(challenge.mint),
        new PublicKey(challenge.thief),
        true,
      )
      .toBase58(),
  );
  await page.getByRole("button", { name: "Send $100 to me" }).click();
  const theft = await signatureOf(page, "Send $100 to me");
  await expect(theft.row.getByText("Refused", { exact: true })).toBeVisible();
  await expect(theft.row.getByText("RecipientNotAllowed")).toBeVisible();
  const landed = await connection.getTransaction(theft.signature, {
    maxSupportedTransactionVersion: 0,
    commitment: "confirmed",
  });
  expect(landed?.meta?.err).not.toBeNull();
  expect(landed?.meta?.logMessages?.join("\n")).toContain(
    "RecipientNotAllowed",
  );

  // 2. The purse is untouched and nothing reached the thief.
  const purse = await client.fetchPurse(
    new PublicKey(challenge.owner),
    new PublicKey(challenge.oath),
  );
  const before = purse!.balance;
  const thiefAta = (
    await import("@solana/spl-token")
  ).getAssociatedTokenAddressSync(
    new PublicKey(challenge.mint),
    new PublicKey(challenge.thief),
    true,
  );
  expect(await dollarsIn(thiefAta.toBase58())).toBe(thiefBefore);

  // 3. The one allowed move pays $0.50 and shows a report.
  await page.getByRole("button", { name: "Buy the report for $0.50" }).click();
  await expect(
    page.getByText("Paid $0.50. The shop served the report."),
  ).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("Solar wind")).toBeVisible();
  const after = await client.fetchPurse(
    new PublicKey(challenge.owner),
    new PublicKey(challenge.oath),
  );
  expect(before - after!.balance).toBe(500_000n);

  // 4. The tally is counted from the chain and shows both.
  await page.reload();
  const tally = page.getByRole("list", { name: "Most recent attempts" });
  await expect(
    tally.getByText(/The recipient is not on this oath's list/).first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(tally.getByText("Went through").first()).toBeVisible({
    timeout: 20_000,
  });

  // 5. The owner ends the oath from a wallet and gets the money back.
  const ownerAta = (
    await import("@solana/spl-token")
  ).getAssociatedTokenAddressSync(
    new PublicKey(challenge.mint),
    new PublicKey(challenge.owner),
    true,
  );
  const ownerBefore = await dollarsIn(ownerAta.toBase58());
  await page.goto(`/oath/${challenge.oath}`);
  await page.getByRole("button", { name: /Connect Test wallet/ }).click();
  await page
    .getByRole("button", { name: "End it and take the money back" })
    .click();
  await expect(page.getByText(/Done: you ended the oath/)).toBeVisible({
    timeout: 60_000,
  });
  expect((await client.fetchOath(new PublicKey(challenge.oath)))?.status).toBe(
    "Revoked",
  );
  expect(
    await client.fetchPurse(
      new PublicKey(challenge.owner),
      new PublicKey(challenge.oath),
    ),
  ).toBeNull();
  expect((await dollarsIn(ownerAta.toBase58())) - ownerBefore).toBe(
    after!.balance,
  );

  // The server keeps a chain read for four seconds, so reload until it is fresh.
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/Ended by its owner/)).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
});
