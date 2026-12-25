/** Test dollars have six decimals, like USDC. */
export function dollars(amount: bigint): string {
  const whole = amount / 1_000_000n;
  const cents = Number((amount % 1_000_000n) / 10_000n);
  const text = whole.toLocaleString("en-US");
  return cents === 0
    ? `$${text}`
    : `$${text}.${String(cents).padStart(2, "0")}`;
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export const longDate = (unixSeconds: number) =>
  DATE.format(new Date(unixSeconds * 1000));

export const shortAddress = (address: string) =>
  `${address.slice(0, 4)}\u2060…\u2060${address.slice(-4)}`;

/** "3 minutes ago", counted from `now`, both in unix seconds. */
export function ago(then: number, now: number): string {
  const s = Math.max(0, now - then);
  if (s < 60) return "just now";
  const unit = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? "" : "s"} ago`;
  if (s < 3600) return unit(Math.floor(s / 60), "minute");
  if (s < 86400) return unit(Math.floor(s / 3600), "hour");
  return unit(Math.floor(s / 86400), "day");
}
