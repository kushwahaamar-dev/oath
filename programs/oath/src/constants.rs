use anchor_lang::prelude::*;

pub const OATH_SEED: &[u8] = b"oath";

pub const VAULT_SEED: &[u8] = b"vault";

pub const CONFIG_SEED: &[u8] = b"config";

pub const AGENT_SEED: &[u8] = b"agent";

pub const RECEIPT_SEED: &[u8] = b"receipt";

pub const MAX_PURPOSE_URI_LEN: usize = 128;

pub const MAX_ALLOWED_ACTION_TYPES: usize = 8;

pub const MAX_ALLOWED_RECIPIENTS: usize = 16;

pub const MAX_DOMAIN_LEN: usize = 253;

pub const MAX_AGENT_NAME_LEN: usize = 64;

pub const MAX_METADATA_URI_LEN: usize = 128;

/// Maximum Merkle proof depth (supports up to 65,536 whitelisted domains).
pub const MAX_MERKLE_PROOF_LEN: usize = 16;

/// How many oaths deep sub-agents can hire sub-agents.
pub const MAX_DELEGATION_DEPTH: u8 = 3;

/// Maximum configurable keeper fee for permissionless expiry (0.01 SOL).
pub const MAX_KEEPER_FEE_LAMPORTS: u64 = 10_000_000;

/// Whatever the config says, settling an oath never costs its agent more than
/// one part in this many of the stake.
pub const MIN_STAKE_PER_KEEPER_FEE: u64 = 10;

/// No oath can end later than this many seconds from now: a permission nobody
/// looks at again should run out by itself.
pub const MAX_OATH_SECS: i64 = 366 * 24 * 60 * 60;

/// An oath's id is the time it is made, in milliseconds, give or take this many
/// seconds. An oath can only be closed once its id is out of date, so no other
/// can ever have its address, and old rulings, receipts and token approvals can
/// never fit a new oath.
pub const ID_WINDOW_SECS: u64 = 60 * 60;

/// Domain leaf prefix for SHA-256 Merkle hashing (prevents second-preimage attacks).
pub const DOMAIN_LEAF_PREFIX: &[u8] = b"oath:domain:";

/// After expiry the judge has this long to rule. Then the stake can only go
/// back to the agent. The user can release it sooner with `fulfill_oath`.
pub const CLAIM_WINDOW_SECS: i64 = 24 * 60 * 60;

/// First bytes of every message the judge signs, so a signature made for
/// anything else can never be replayed as a slash.
pub const SLASH_DOMAIN: &[u8] = b"oath:slash:v2";

/// The loader that owns upgradeable programs on every Solana cluster.
pub const UPGRADEABLE_LOADER_ID: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
