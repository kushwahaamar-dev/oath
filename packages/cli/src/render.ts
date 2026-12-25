import {
  formatTime,
  type OathAccountView,
  statusAt,
  type Spending,
  isLive,
} from "@oath-protocol/sdk";

/** What a command produced: `data` for --json, `text` for people. */
export interface Result {
  data: object;
  text: string;
  /** The command ran, but its answer is "no": the exit code is 1. */
  failed?: boolean;
}

export const toJson = (value: object) =>
  JSON.stringify(
    value,
    (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
    2,
  );

export const when = formatTime;

/** "Active", or why it is not: ended, or stopped because of an oath above. */
export function describeStatus(
  oath: Pick<OathAccountView, "status" | "expiry">,
  now: number,
  spending?: Spending,
): string {
  const status = statusAt(oath, now);
  if (status === "Active" && spending && !isLive(spending)) {
    return "Stopped (an oath above it has ended)";
  }
  return status === "Expired" ? `Expired (ended ${when(oath.expiry)})` : status;
}

export function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, i) =>
    Math.max(...rows.map((r) => r[i]!.length)),
  );
  return rows
    .map((r) =>
      r
        .map((cell, i) => cell.padEnd(widths[i]!))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
