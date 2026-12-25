use anchor_lang::prelude::*;

pub const OATH_SEED: &[u8] = b"oath";

pub const VAULT_SEED: &[u8] = b"vault";

pub const CONFIG_SEED: &[u8] = b"config";

pub const AGENT_SEED: &[u8] = b"agent";

pub const DELEGATION_SEED: &[u8] = b"delegation";

pub const RECEIPT_SEED: &[u8] = b"receipt";

pub const MAX_PURPOSE_URI_LEN: usize = 128;

pub const MAX_ALLOWED_ACTION_TYPES: usize = 8;

pub const MAX_ALLOWED_RECIPIENTS: usize = 16;

pub const MAX_DOMAIN_LEN: usize = 253;

pub const MAX_AGENT_NAME_LEN: usize = 64;

pub const MAX_METADATA_URI_LEN: usize = 128;

/// Maximum Merkle proof depth (supports up to 65,536 whitelisted domains).
pub const MAX_MERKLE_PROOF_LEN: usize = 16;

/// Maximum recursive sub-oath delegation depth.
pub const MAX_DELEGATION_DEPTH: u8 = 3;

/// Maximum configurable keeper fee for permissionless expiry (0.01 SOL).
pub const MAX_KEEPER_FEE_LAMPORTS: u64 = 10_000_000;

/// Domain leaf prefix for SHA-256 Merkle hashing (prevents second-preimage attacks).
pub const DOMAIN_LEAF_PREFIX: &[u8] = b"oath:domain:";

/// After expiry the judge still has this long to rule before the stake can go
/// back to the agent. The user can release it sooner with `fulfill_oath`.
pub const CLAIM_WINDOW_SECS: i64 = 24 * 60 * 60;

/// First bytes of every message the judge signs, so a signature made for
/// anything else can never be replayed as a slash.
pub const SLASH_DOMAIN: &[u8] = b"oath:slash:v1";

/// Default oracle pubkey authorized to attest slash violations when no
/// `ProtocolConfig` account is initialized.
pub const ORACLE_PUBKEY_BYTES: [u8; 32] = [
    141, 112, 112, 161, 70, 208, 14, 75, 252, 241, 108, 130, 239, 140, 80, 180, 175, 95, 1, 190,
    160, 230, 133, 137, 24, 6, 40, 74, 233, 252, 228, 218,
];

pub fn oracle_pubkey() -> Pubkey {
    Pubkey::new_from_array(ORACLE_PUBKEY_BYTES)
}

/// The loader that owns upgradeable programs on every Solana cluster.
pub const UPGRADEABLE_LOADER_ID: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
