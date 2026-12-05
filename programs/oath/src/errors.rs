use anchor_lang::prelude::*;

#[error_code]
pub enum OathError {
    #[msg("Action type is not in this oath's allowed list.")]
    UnauthorizedActionType,

    #[msg("Recipient is not in this oath's whitelist.")]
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

    #[msg("Domain set does not match the hash committed at creation.")]
    DomainSetMismatch,

    #[msg("Domain is not in this oath's committed set.")]
    DomainNotAllowed,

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

    #[msg("Extension parameters must strictly expand expiry or caps.")]
    InvalidExtension,

    #[msg("Delegated sub-oath exceeds parent oath scope, budget, or expiry.")]
    DelegationScopeExceeded,

    #[msg("Delegation depth exceeds protocol maximum.")]
    DelegationDepthExceeded,

    #[msg("Oath must be in a terminal state before closing.")]
    OathNotTerminal,

    #[msg("Stake vault must be empty before closing oath.")]
    VaultNotEmpty,

    #[msg("Agent name exceeds maximum length.")]
    AgentNameTooLong,

    #[msg("Metadata URI exceeds maximum length.")]
    MetadataUriTooLong,

    #[msg("Keeper fee exceeds protocol maximum.")]
    KeeperFeeTooHigh,

    #[msg("Parent oath is still active and unexpired; cascade revocation not permitted.")]
    ParentOathStillActive,

    #[msg("Delegation link does not match the provided parent and child oaths.")]
    InvalidDelegationLink,

    #[msg("Receipt sequence number does not match oath.action_count + 1.")]
    InvalidReceiptSequence,

    #[msg("Provided AgentProfile PDA does not match the oath's agent.")]
    InvalidAgentProfile,
}

pub fn is_scope_violation(err: &OathError) -> bool {
    matches!(
        err,
        OathError::UnauthorizedActionType
            | OathError::RecipientNotAllowed
            | OathError::DomainNotAllowed
            | OathError::InvalidDomainProof
    )
}
