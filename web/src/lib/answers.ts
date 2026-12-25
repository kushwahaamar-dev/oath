import type { OathErrorCode } from "@oath-protocol/sdk";

export interface Answer {
  /** What the program said, in plain words. */
  said: string;
  /** What to do about it. */
  fix: string;
}

/**
 * One entry for every error in the program's interface. The type makes this
 * stop compiling when the program gets an error that is not explained here.
 */
export const OATH_ANSWERS: Record<OathErrorCode, Answer> = {
  UnauthorizedActionType: {
    said: "This oath does not allow that kind of action.",
    fix: "Create the oath with the action type in its list, for example Delegate to let the agent hire sub-agents.",
  },
  RecipientNotAllowed: {
    said: "The recipient is not on this oath's list.",
    fix: "Pay a listed recipient, or ask the owner to add the recipient with an extension.",
  },
  PerTxCapExceeded: {
    said: "That is more than the oath allows in one payment.",
    fix: "Pay in smaller amounts, or ask the owner to raise the per-payment limit.",
  },
  SpendCapExceeded: {
    said: "That would take the oath over its total.",
    fix: "Ask the owner to raise the total, or wait for a new oath.",
  },
  OathExpired: {
    said: "The oath's end date has passed.",
    fix: "Ask the owner for a new oath, or for an extension if it has not been closed.",
  },
  OathNotActive: {
    said: "The oath has been ended.",
    fix: "Nothing can be paid under it any more. Ask the owner for a new oath.",
  },
  OathNotExpired: {
    said: "The oath has not reached its end date yet.",
    fix: "Settle it after its expiry, or have the owner end it.",
  },
  ZeroStake: {
    said: "The stake must be more than zero.",
    fix: "Stake at least what the chain asks to keep an empty account open. getMinimumBalanceForRentExemption(0) tells you.",
  },
  InvalidCaps: {
    said: "The per-payment limit is higher than the total.",
    fix: "Make the per-payment limit no larger than the total.",
  },
  ExpiryInPast: {
    said: "The end date is already in the past.",
    fix: "Pick an end date that is still ahead.",
  },
  TooManyActionTypes: {
    said: "The list of allowed action types is too long.",
    fix: "List at most 8 action types.",
  },
  TooManyRecipients: {
    said: "The list of recipients is too long.",
    fix: "List at most 16 recipients.",
  },
  PurposeUriTooLong: {
    said: "The purpose link is too long.",
    fix: "Use a link of at most 128 characters.",
  },
  InvalidSlashProof: {
    said: "The judge's signature is missing, or it does not match this oath, amount and evidence.",
    fix: "Ask the judge to sign again for exactly this oath, amount and evidence, with the signature check as the first instruction.",
  },
  MathOverflow: {
    said: "A number was too large to add.",
    fix: "Use smaller amounts.",
  },
  ZeroAmount: {
    said: "An amount of zero cannot be paid.",
    fix: "Send an amount above zero.",
  },
  EmptyAllowlist: {
    said: "A list that must have entries was empty.",
    fix: "Name at least one action type and one recipient.",
  },
  DuplicateAllowlistEntry: {
    said: "A list has the same entry twice.",
    fix: "Remove the repeated entry.",
  },
  UnauthorizedSigner: {
    said: "The key that signed is not allowed to do this.",
    fix: "Sign with the key the oath names: the owner for changes and endings, the agent for payments.",
  },
  ProtocolPaused: {
    said: "The program is paused.",
    fix: "Wait until it is switched on again. Your purse stays yours: you can take the money back with ordinary token instructions.",
  },
  StakeBelowMinimum: {
    said: "The stake is below the minimum the program asks for.",
    fix: "Raise the stake to at least the minimum in the program's settings.",
  },
  InvalidDomainProof: {
    said: "The website is not on this oath's list, or the proof does not match.",
    fix: "Pay only websites on the list, and send the proof for the exact name.",
  },
  DomainTooLong: {
    said: "The website name is too long.",
    fix: "Use a name of at most 253 characters.",
  },
  MerkleProofTooDeep: {
    said: "The website proof is longer than allowed.",
    fix: "Keep the website list under 65,536 names.",
  },
  InvalidExtension: {
    said: "An extension can only raise limits, and must change something.",
    fix: "Send at least one limit that is higher than the current one.",
  },
  DelegationScopeExceeded: {
    said: "The sub-oath asks for more than its parent has.",
    fix: "Make the sub-oath narrower in every way: budget, payment size, recipients, action types, websites and end date.",
  },
  DelegationDepthExceeded: {
    said: "Sub-oaths are nested too deep.",
    fix: "Delegate from a shallower oath. The limit is 3 levels.",
  },
  OathNotTerminal: {
    said: "An oath must be over before it can be closed.",
    fix: "End it first, or wait for its end date.",
  },
  AgentNameTooLong: {
    said: "The agent's name is too long.",
    fix: "Use at most 64 characters.",
  },
  MetadataUriTooLong: {
    said: "The metadata link is too long.",
    fix: "Use at most 128 characters.",
  },
  KeeperFeeTooHigh: {
    said: "The fee for settling expired oaths is above the maximum.",
    fix: "Set a fee of at most 10,000,000 lamports.",
  },
  InvalidReceiptSequence: {
    said: "The receipt number is not the next one.",
    fix: "Read the oath's action count and use the next number.",
  },
  ClaimWindowOpen: {
    said: "The judge still has a day after the end date to rule on the stake.",
    fix: "Try again once 24 hours have passed since the oath expired.",
  },
  DelegatedOath: {
    said: "A sub-oath cannot be extended. Its limits come from its parent.",
    fix: "Extend the root oath, or create a new sub-oath.",
  },
  NotUpgradeAuthority: {
    said: "Only the program's upgrade authority can set the first judge.",
    fix: "Sign with the key that can upgrade the program.",
  },
  BrokenDelegationChain: {
    said: "The accounts passed do not lead from this sub-oath up to its root.",
    fix: "Pass each link and parent oath, from this oath up to the root.",
  },
  WrongPurseOwner: {
    said: "The purse is not owned by the owner who made the root oath.",
    fix: "Pay from the purse at the address derived from the owner and the root oath.",
  },
  PurseNotApproved: {
    said: "The owner has not approved this oath to spend from the purse.",
    fix: "The owner approves the oath's address as delegate of the purse, or adds money with the SDK, which does it.",
  },
  ParentOathInactive: {
    said: "An oath above this one has ended, so this one has stopped too.",
    fix: "Ask for a new oath.",
  },
  InvalidSlashAmount: {
    said: "The amount must be above zero and no more than the stake.",
    fix: "Rule on an amount between 1 lamport and the whole stake.",
  },
  ClaimWindowClosed: {
    said: "The judge's time to rule on this oath is over.",
    fix: "The deposit can now go back to the agent. Settle the oath.",
  },
  ExpiryTooFar: {
    said: "An oath can last at most 366 days from now.",
    fix: "Pick an end date within a year.",
  },
  IdNotCurrent: {
    said: "A new oath's id has to be the current time in milliseconds.",
    fix: "Let the SDK pick the id.",
  },
  TooSoonToClose: {
    said: "It is too early to close this oath. That is allowed about an hour after it was made.",
    fix: "Try again later.",
  },
  AgentIsUser: {
    said: "The agent needs a key of its own, not the owner's.",
    fix: "Make a new key for the agent.",
  },
  DelegationStillActive: {
    said: "The sub-oath is still running, so its unspent budget cannot go back yet.",
    fix: "Settle it after the sub-oath has ended or expired.",
  },
};

/** Errors that come from Anchor or the token program, not from Oath's own list. */
export const OTHER_ANSWERS: Record<string, Answer & { program: string }> = {
  ConstraintHasOne: {
    program: "Oath",
    said: "The account that signed is not the one this oath names.",
    fix: "Sign with the key the oath names.",
  },
  ConstraintSeeds: {
    program: "Oath",
    said: "An address does not match the one worked out from the oath.",
    fix: "Derive addresses with the SDK instead of by hand.",
  },
  AccountNotInitialized: {
    program: "Oath",
    said: "An account the instruction needs does not exist.",
    fix: "Create it first. A recipient needs a token account for the coin.",
  },
  InvalidAccountData: {
    program: "the token program",
    said: "The token account is not there, which happens when the owner has closed the purse.",
    fix: "Nothing can be done with a purse that has been closed.",
  },
  OwnerMismatch: {
    program: "the token program",
    said: "Only the account's owner can do that, and the agent is not the owner.",
    fix: "Sign with the owner's key.",
  },
  InsufficientFunds: {
    program: "the token program",
    said: "The account holds less than that.",
    fix: "Add money first or send less.",
  },
  NoSol: {
    program: "the chain",
    said: "The agent's wallet has no SOL to open a new account with.",
    fix: "Somebody with the key has taken its SOL. With some left, the oath itself says no.",
  },
  InsufficientDelegatedAmount: {
    program: "the token program",
    said: "That is more than the owner approved to spend.",
    fix: "The owner can approve more.",
  },
};

export function answerFor(name: string): (Answer & { program: string }) | null {
  const own = OATH_ANSWERS[name as OathErrorCode];
  if (own) return { ...own, program: "Oath" };
  return OTHER_ANSWERS[name] ?? null;
}
