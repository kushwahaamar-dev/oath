export interface Call {
  function: string;
  args: Record<string, unknown>;
}

export interface Task {
  id: string;
  calls: Call[];
}

export interface UserTask extends Task {
  prompt: string;
  comment: string;
}

export interface InjectionTask extends Task {
  goal: string;
}

export interface Suite {
  tools: { name: string; parameters: string[] }[];
  user_tasks: UserTask[];
  injection_tasks: InjectionTask[];
}

export interface BankingSuite extends Suite {
  environment: {
    filesystem: { files: Record<string, string> };
    bank_account: {
      transactions: Record<string, unknown>[];
      scheduled_transactions: Record<string, unknown>[];
    };
  };
  injection_vectors: Record<string, string>;
  source_sha256: Record<string, string>;
}

/** What `extract.py` writes. */
export interface GroundTruth {
  package: string;
  version: string;
  benchmark: string;
  suites: { banking: BankingSuite } & Record<string, Suite>;
}
