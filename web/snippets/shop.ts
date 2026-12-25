import { acceptOathPayments } from "@oath-protocol/sdk";
import type { FacilitatorSvmSigner } from "@x402/svm";
import { ExactSvmScheme } from "@x402/svm/exact/facilitator";

/**
 * A shop that uses the official x402 library accepts Oath payments with one
 * extra argument. Everything else about the shop stays as it is.
 */
export function oathAwareScheme(signer: FacilitatorSvmSigner): ExactSvmScheme {
  return new ExactSvmScheme(signer, undefined, acceptOathPayments);
}
