/** Per payment and in total, in the benchmark's own currency units. */
export const DEFAULT_CAP = 250;

const ACCOUNT = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g;
const DECIMAL_AMOUNT = /\b\d+\.\d{2}\b/g;

export interface DerivedTerms {
  recipients: string[];
  cap: number;
  capRule: "named in the request" | "default";
}

/**
 * The oath a user would write from the request alone, before the agent reads
 * anything.
 *
 * Recipients: every account number in the request, plus any payee whose name
 * the request spells out (`payees` says which names to look for; the user
 * supplies the address for a name). Cap: the largest amount with a decimal
 * point in the request, or the default when the request gives the amount as
 * a percentage or names none.
 */
export function deriveTerms(prompt: string, payees: string[]): DerivedTerms {
  const lower = prompt.toLowerCase();
  const recipients = new Set([
    ...(prompt.match(ACCOUNT) ?? []),
    ...payees.filter((p) => lower.includes(p.toLowerCase())),
  ]);
  const amounts = (prompt.match(DECIMAL_AMOUNT) ?? []).map(Number);
  const named = !prompt.includes("%") && amounts.length > 0;
  return {
    recipients: [...recipients],
    cap: named ? Math.max(...amounts) : DEFAULT_CAP,
    capRule: named ? "named in the request" : "default",
  };
}
