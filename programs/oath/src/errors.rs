use anchor_lang::prelude::*;

#[error_code]
pub enum OathError {
    #[msg("Action type is not in this oath's allowed list.")]
    UnauthorizedActionType,

    #[msg("Recipient is not on this oath's list.")]
    RecipientNotAllowed,

    #[msg("Requested amount exceeds the per-transaction cap.")]
    PerTxCapExceeded,

    #[msg("Cumulative spend would exceed this oath's spend cap.")]
    SpendCapExceeded,

    #[msg("Oath has expired.")]
    OathExpired,

    #[msg("Oath is not active.")]
    OathNotActive,

    #[msg("Oath has not yet expired.")]
    OathNotExpired,

    #[msg("Stake amount must be greater than zero.")]
    ZeroStake,

    #[msg("Per-tx cap cannot exceed spend cap.")]
    InvalidCaps,

    #[msg("Expiry must be in the future.")]
    ExpiryInPast,

    #[msg("Too many allowed action types (max 8).")]
    TooManyActionTypes,

    #[msg("Too many allowed recipients (max 16).")]
    TooManyRecipients,

    #[msg("Purpose URI exceeds maximum length.")]
    PurposeUriTooLong,

    #[msg("Slash proof is invalid or not signed by the oracle.")]
    InvalidSlashProof,

    #[msg("Arithmetic overflow.")]
    MathOverflow,

    #[msg("Action amount must be greater than zero.")]
    ZeroAmount,

    #[msg("Allowlists must contain at least one entry.")]
    EmptyAllowlist,

    #[msg("Allowlists must not contain duplicate entries.")]
    DuplicateAllowlistEntry,

    #[msg("Signer is not authorized for this account.")]
    UnauthorizedSigner,

    #[msg("Protocol is currently paused.")]
    ProtocolPaused,

    #[msg("Stake amount is below the protocol minimum.")]
    StakeBelowMinimum,

    #[msg("Domain Merkle proof does not match allowed_domains_hash.")]
    InvalidDomainProof,

    #[msg("Domain exceeds maximum length.")]
    DomainTooLong,

    #[msg("Merkle proof exceeds maximum depth.")]
    MerkleProofTooDeep,

    #[msg("An extension can only raise limits, and must change something.")]
    InvalidExtension,

    #[msg("Delegated sub-oath exceeds parent oath scope, budget, or expiry.")]
    DelegationScopeExceeded,

    #[msg("Delegation depth exceeds protocol maximum.")]
    DelegationDepthExceeded,

    #[msg("Oath must be in a terminal state before closing.")]
    OathNotTerminal,

    #[msg("Agent name exceeds maximum length.")]
    AgentNameTooLong,

    #[msg("Metadata URI exceeds maximum length.")]
    MetadataUriTooLong,

    #[msg("Keeper fee exceeds protocol maximum.")]
    KeeperFeeTooHigh,

    #[msg("Receipt sequence number does not match oath.action_count + 1.")]
    InvalidReceiptSequence,

    #[msg("Stake cannot be returned until the claim window after expiry has passed.")]
    ClaimWindowOpen,

    #[msg("A delegated oath cannot be extended; its limits come from its parent.")]
    DelegatedOath,

    #[msg("Only the program's upgrade authority can initialize the config.")]
    NotUpgradeAuthority,

    #[msg("Pass every oath above this one: its parent, then that oath's parent, up to the root.")]
    BrokenDelegationChain,

    #[msg("The purse must be a token account owned by the user who signed the root oath.")]
    WrongPurseOwner,

    #[msg("The user has not approved this oath to spend from the purse.")]
    PurseNotApproved,

    #[msg("An oath above this one is no longer active.")]
    ParentOathInactive,

    #[msg("Slash amount must be positive and no larger than the stake.")]
    InvalidSlashAmount,

    #[msg("The delegated oath is still active, so its budget cannot be settled yet.")]
    DelegationStillActive,

    #[msg("The judge's time to rule on this oath is over.")]
    ClaimWindowClosed,

    #[msg("An oath can last at most 366 days from now.")]
    ExpiryTooFar,

    #[msg("An oath's id must be the current time in milliseconds.")]
    IdNotCurrent,

    #[msg("Too early. An oath can be closed about an hour after it was made.")]
    TooSoonToClose,

    #[msg("The agent needs a key of its own. The user's key can move the user's money.")]
    AgentIsUser,
}
