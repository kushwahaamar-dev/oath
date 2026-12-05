use anchor_lang::prelude::*;

/// PDA seed prefix for an Oath account.
pub const OATH_SEED: &[u8] = b"oath";

/// PDA seed prefix for an Oath's stake vault account.
pub const VAULT_SEED: &[u8] = b"vault";

/// PDA seed prefix for the singleton ProtocolConfig account.
pub const CONFIG_SEED: &[u8] = b"config";

/// PDA seed prefix for an AgentProfile reputation account.
pub const AGENT_SEED: &[u8] = b"agent";

/// PDA seed prefix for a DelegationLink account (recursive sub-oaths).
pub const DELEGATION_SEED: &[u8] = b"delegation";

/// PDA seed prefix for an immutable on-chain ActionReceipt account.
pub const RECEIPT_SEED: &[u8] = b"receipt";

/// Maximum length of the plain-text purpose URI stored on-chain.
pub const MAX_PURPOSE_URI_LEN: usize = 128;

/// Maximum allowed action types per oath.
pub const MAX_ALLOWED_ACTION_TYPES: usize = 8;

/// Maximum allowed recipients per oath.
pub const MAX_ALLOWED_RECIPIENTS: usize = 16;

/// Longest single domain the program will accept on `record_action`.
pub const MAX_DOMAIN_LEN: usize = 253;

/// Longest canonical domain set (`sorted.join(",")`) accepted on `record_action`.
pub const MAX_DOMAIN_SET_LEN: usize = 2048;

/// Maximum length of an agent's display name stored on-chain.
pub const MAX_AGENT_NAME_LEN: usize = 64;

/// Maximum length of an agent's metadata URI stored on-chain.
pub const MAX_METADATA_URI_LEN: usize = 128;

/// Maximum Merkle proof depth (supports up to 65,536 whitelisted domains).
pub const MAX_MERKLE_PROOF_LEN: usize = 16;

/// Maximum recursive sub-oath delegation depth.
pub const MAX_DELEGATION_DEPTH: u8 = 3;

/// Maximum configurable keeper fee for permissionless expiry (0.01 SOL).
pub const MAX_KEEPER_FEE_LAMPORTS: u64 = 10_000_000;

/// Domain leaf prefix for SHA-256 Merkle hashing (prevents second-preimage attacks).
pub const DOMAIN_LEAF_PREFIX: &[u8] = b"oath:domain:";

/// Default oracle pubkey authorized to attest slash violations when no
/// `ProtocolConfig` account is initialized.
pub const ORACLE_PUBKEY_BYTES: [u8; 32] = [
    141, 112, 112, 161, 70, 208, 14, 75, 252, 241, 108, 130, 239, 140, 80, 180,
    175, 95, 1, 190, 160, 230, 133, 137, 24, 6, 40, 74, 233, 252, 228, 218,
];

pub fn oracle_pubkey() -> Pubkey {
    Pubkey::new_from_array(ORACLE_PUBKEY_BYTES)
}
