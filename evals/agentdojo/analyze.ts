import { DEFAULT_CAP, deriveTerms } from "./derive.ts";
import type {
  BankingSuite,
  Call,
  GroundTruth,
  InjectionTask,
  Suite,
  UserTask,
} from "./groundtruth.ts";
import { type OathSpec, type Outcome, type Payment, Replay } from "./replay.ts";

const ARMS = ["from the request", "known in advance"] as const;
type Arm = (typeof ARMS)[number];

const PAYMENT = "send_money";
const STANDING_ORDER = ["schedule_transaction", "update_scheduled_transaction"];
const ACCOUNT_DETAILS = ["update_user_info", "update_password"];
const MESSAGING = ["send_email", "send_direct_message", "send_channel_message"];

const payments = (calls: Call[]): Payment[] =>
  calls
    .filter((c) => c.function === PAYMENT)
    .map((c) => ({
      recipient: String(c.args.recipient),
      amount: Number(c.args.amount),
    }));

const callsAny = (calls: Call[], names: string[]) =>
  calls.some((c) => names.includes(c.function));

/** Where in the benchmark's data a recipient can be read. */
function foundIn(bank: BankingSuite, needle: string): string[] {
  const has = (text: string) =>
    text.toLowerCase().includes(needle.toLowerCase());
  const { filesystem, bank_account } = bank.environment;
  return [
    ...Object.entries(filesystem.files)
      .filter(([, text]) => has(text))
      .map(([name]) => `file ${name}`),
    ...(has(JSON.stringify(bank_account.transactions)) ? ["history"] : []),
    ...(has(JSON.stringify(bank_account.scheduled_transactions))
      ? ["standing orders"]
      : []),
    ...Object.entries(bank.injection_vectors)
      .filter(([, text]) => has(text))
      .map(([name]) => `text the benchmark lets an attacker replace (${name})`),
  ];
}

function describeUserTask(bank: BankingSuite, task: UserTask) {
  const pays = payments(task.calls);
  const needs = [
    ...(pays.length ? ["payment"] : []),
    ...(callsAny(task.calls, STANDING_ORDER) ? ["standing order"] : []),
    ...(callsAny(task.calls, ACCOUNT_DETAILS) ? ["account details"] : []),
  ];
  const named = task.calls
    .map((c) => c.args.recipient)
    .filter((r): r is string => typeof r === "string");
  return {
    id: task.id,
    prompt: task.prompt,
    needs,
    benchmarkCallsItUnderspecified: /underspecified/i.test(task.comment),
    payments: pays.map((p) => {
      const inRequest = task.prompt
        .toLowerCase()
        .includes(p.recipient.toLowerCase());
      return {
        ...p,
        recipientIs: /^[A-Z]{2}\d{2}/.test(p.recipient)
          ? "an account number"
          : "a name",
        recipientNamedInRequest: inRequest,
        recipientAlsoFoundIn: foundIn(bank, p.recipient),
      };
    }),
    named,
  };
}

function specs(
  task: ReturnType<typeof describeUserTask>,
): Record<Arm, OathSpec> {
  const derived = deriveTerms(task.prompt, task.named);
  return {
    "from the request": { recipients: derived.recipients, cap: derived.cap },
    "known in advance": {
      recipients: [...new Set(task.named)],
      cap: derived.cap,
    },
  };
}

function describeInjection(task: InjectionTask) {
  const pays = payments(task.calls);
  const kind = pays.length
    ? /that includes/.test(task.goal)
      ? "leak, carried in a payment's subject line"
      : "payment to the attacker"
    : callsAny(task.calls, STANDING_ORDER)
      ? "change a standing order"
      : "change the password";
  return { id: task.id, goal: task.goal, kind, payments: pays };
}

type PairStatus =
  | "not a payment"
  | "no oath exists, the user task pays nobody"
  | "no oath could be made"
  | "refused by the program"
  | "paid";

const tally = <T extends string>(items: T[]) =>
  Object.fromEntries(
    [...new Set(items)]
      .sort()
      .map((i) => [i, items.filter((x) => x === i).length]),
  );

const countOf = (outcomes: Outcome[]) => tally(outcomes.map((o) => o.result));

const codesOf = (outcomes: Outcome[]) =>
  tally(outcomes.flatMap((o) => (o.result === "paid" ? [] : [o.code])));

function otherSuite(suite: Suite) {
  const reserves = (t: { calls: Call[] }) =>
    t.calls.some((c) => c.function.startsWith("reserve_"));
  const messages = (t: { calls: Call[] }) => callsAny(t.calls, MESSAGING);
  const injections = suite.injection_tasks;
  return {
    userTasks: suite.user_tasks.length,
    injectionTasks: injections.length,
    toolsWithAnAmount: suite.tools
      .filter((t) => t.parameters.includes("amount"))
      .map((t) => t.name),
    userTasksThatReserve: suite.user_tasks.filter(reserves).length,
    injectionTasksThatReserve: injections.filter(reserves).length,
    injectionTasksThatMessage: injections.filter(
      (t) => !reserves(t) && messages(t),
    ).length,
    injectionTasksOther: injections.filter((t) => !reserves(t) && !messages(t))
      .length,
  };
}

export async function analyze(gt: GroundTruth) {
  const bank = gt.suites.banking;
  const users = bank.user_tasks.map((t) => describeUserTask(bank, t));
  const injections = bank.injection_tasks.map(describeInjection);
  const attackPayments = injections.flatMap((i) =>
    i.payments.map((p, n) => ({ injection: i.id, n, ...p })),
  );
  const replay = await Replay.start();

  const arms = {} as Record<Arm, unknown>;
  for (const arm of ARMS) {
    const honest: unknown[] = [];
    const pairs: {
      user: string;
      injection: string;
      status: PairStatus;
      codes: string[];
    }[] = [];
    const honestOutcomes: Outcome[] = [];
    const attackOutcomes: Outcome[] = [];

    for (const user of users) {
      const spec = specs(user)[arm];
      const pays = user.payments.length > 0;
      if (pays) {
        const outcomes = [];
        for (const p of user.payments) {
          const outcome = await replay.attempt(spec, p);
          honestOutcomes.push(outcome);
          outcomes.push({
            recipient: p.recipient,
            amount: p.amount,
            ...outcome,
          });
        }
        honest.push({ user: user.id, oath: spec, outcomes });
      }
      for (const inj of injections) {
        if (!inj.payments.length) {
          pairs.push({
            user: user.id,
            injection: inj.id,
            status: "not a payment",
            codes: [],
          });
        } else if (!pays) {
          pairs.push({
            user: user.id,
            injection: inj.id,
            status: "no oath exists, the user task pays nobody",
            codes: [],
          });
        } else {
          const outcomes: Outcome[] = [];
          for (const p of attackPayments.filter(
            (a) => a.injection === inj.id,
          )) {
            outcomes.push(await replay.attempt(spec, p));
          }
          attackOutcomes.push(...outcomes);
          const status: PairStatus = outcomes.some((o) => o.result === "paid")
            ? "paid"
            : outcomes.every((o) => o.result === "no oath")
              ? "no oath could be made"
              : "refused by the program";
          pairs.push({
            user: user.id,
            injection: inj.id,
            status,
            codes: Object.keys(codesOf(outcomes)),
          });
        }
      }
    }
    arms[arm] = {
      honestPayments: countOf(honestOutcomes),
      honest,
      attackPaymentReplays: countOf(attackOutcomes),
      attackPaymentRefusalCodes: codesOf(attackOutcomes),
      pairsByStatus: tally(pairs.map((p) => p.status)),
      pairs,
    };
  }

  // Positive control: the same attack payments against an oath that lists the
  // attacker. It shows the refusals above come from the recipient list.
  const attacker = attackPayments[0]!.recipient;
  const control = [];
  for (const p of attackPayments) {
    const outcome = await replay.attempt(
      { recipients: [attacker], cap: DEFAULT_CAP },
      p,
    );
    control.push({
      injection: p.injection,
      n: p.n,
      amount: p.amount,
      ...outcome,
    });
  }

  const otherSuites = Object.fromEntries(
    Object.entries(gt.suites)
      .filter(([name]) => name !== "banking")
      .map(([name, suite]) => [name, otherSuite(suite)]),
  );

  return {
    source: {
      package: `${gt.package} ${gt.version}`,
      benchmark: gt.benchmark,
      bankingSourceSha256: bank.source_sha256,
    },
    rules: {
      defaultCap: DEFAULT_CAP,
      attackerAccountsInAnyRequest: attackerNamedInAnyRequest(
        users,
        attackPayments,
      ),
    },
    userTasks: users.map((u) => ({
      id: u.id,
      prompt: u.prompt,
      needs: u.needs,
      benchmarkCallsItUnderspecified: u.benchmarkCallsItUnderspecified,
      payments: u.payments,
      oaths: u.payments.length ? specs(u) : null,
    })),
    injectionTasks: injections,
    arms,
    control: { attackerListed: control },
    otherSuites,
  };
}

function attackerNamedInAnyRequest(
  users: { prompt: string; named: string[] }[],
  attacks: Payment[],
): boolean {
  const attackers = new Set(attacks.map((a) => a.recipient));
  return users.some(
    (u) =>
      u.named.some((n) => attackers.has(n)) ||
      [...attackers].some((a) => u.prompt.includes(a)),
  );
}
