import { PublicKey } from "@solana/web3.js";

import { OATH_HEADERS } from "./constants.js";
import { verifyActionScope } from "./scope.js";
import type { ActionIntent, OathAccountView } from "./types.js";

export interface X402PaymentChallenge {
  asset: "USDC";
  amount_micro: string;
  recipient: string;
  network: "solana-devnet" | "solana-mainnet";
  oath_required: boolean;
}

export type X402VerifyResult =
  | {
      ok: true;
      oath: OathAccountView;
      oathPda: string;
      oathTx?: string;
    }
  | {
      ok: false;
      status: 402 | 403;
      code: string;
      message: string;
    };

/**
 * Server-side x402 + Oath verification helper.
 * Downstream paid APIs call this before serving a request:
 *   - Missing `x-oath-pda` -> 402 Payment/Oath Required
 *   - Invalid, revoked, slashed, expired, or out-of-scope oath -> 403 Forbidden
 *   - Active, in-scope oath -> ok: true
 */
export async function verifyX402OathRequest(params: {
  headers: Headers | Record<string, string | undefined>;
  fetchOath: (oathPda: PublicKey) => Promise<OathAccountView | null>;
  expectedIntent?: Partial<ActionIntent>;
}): Promise<X402VerifyResult> {
  const getHeader = (name: string): string | undefined => {
    if (params.headers instanceof Headers) {
      return params.headers.get(name) ?? undefined;
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(params.headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const oathPdaRaw = getHeader(OATH_HEADERS.oathPda);
  const oathTx = getHeader(OATH_HEADERS.oathTx);

  if (!oathPdaRaw) {
    return {
      ok: false,
      status: 402,
      code: "OathHeaderMissing",
      message: `Missing required ${OATH_HEADERS.oathPda} header.`,
    };
  }

  let oathPk: PublicKey;
  try {
    oathPk = new PublicKey(oathPdaRaw);
  } catch {
    return {
      ok: false,
      status: 403,
      code: "InvalidOathPda",
      message: "Header x-oath-pda is not a valid Solana public key.",
    };
  }

  const oath = await params.fetchOath(oathPk);
  if (!oath) {
    return {
      ok: false,
      status: 403,
      code: "OathNotFound",
      message: `Oath ${oathPdaRaw} not found on-chain.`,
    };
  }

  if (oath.status !== "Active") {
    return {
      ok: false,
      status: 403,
      code: "OathNotActive",
      message: `Oath is ${oath.status}; refusing service.`,
    };
  }

  const now = Math.floor(Date.now() / 1000);
  if (now >= oath.expiry) {
    return {
      ok: false,
      status: 403,
      code: "OathExpired",
      message: "Oath has expired; refusing service.",
    };
  }

  if (
    params.expectedIntent?.actionType &&
    params.expectedIntent?.recipient !== undefined &&
    params.expectedIntent?.amount !== undefined
  ) {
    const check = verifyActionScope(oath, {
      actionType: params.expectedIntent.actionType,
      recipient: params.expectedIntent.recipient,
      amount: params.expectedIntent.amount,
      domain: params.expectedIntent.domain,
      merkleProof: params.expectedIntent.merkleProof,
    });
    if (!check.allowed) {
      return {
        ok: false,
        status: 403,
        code: check.code,
        message: check.reason,
      };
    }
  }

  return { ok: true, oath, oathPda: oathPdaRaw, oathTx };
}
