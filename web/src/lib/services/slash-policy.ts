/** On-chain errors that mean the agent left the oath's scope. */
const SCOPE_VIOLATIONS = new Set([
  "UnauthorizedActionType",
  "RecipientNotAllowed",
  "DomainNotAllowed",
]);

/**
 * Stake moves to the user only for a scope breach.
 * Cap, expiry, and malformed plans reject the action and leave the vault alone.
 */
export function isSlashableScopeViolation(code: string | undefined): boolean {
  return code !== undefined && SCOPE_VIOLATIONS.has(code);
}
