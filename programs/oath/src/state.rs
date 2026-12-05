use anchor_lang::prelude::*;

use crate::constants::{
    MAX_AGENT_NAME_LEN, MAX_ALLOWED_ACTION_TYPES, MAX_ALLOWED_RECIPIENTS, MAX_METADATA_URI_LEN,
    MAX_PURPOSE_URI_LEN,
};

/// Categories of action an agent can take.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum ActionType {
    Payment,
    DataRead,
    ApiCall,
    TokenTransfer,
    Signature,
    MultimodalInput,
}

/// Lifecycle states of an oath.
///
/// INVARIANT: transitions are one-way. Active -> {Revoked, Slashed,
/// Fulfilled, Expired}. Terminal states never transition again.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum OathStatus {
    Active,
    Revoked,
    Slashed,
    Fulfilled,
    Expired,
}

/// A signed, scoped, time-bound, stake-backed commitment by an agent.
///
/// PDA seeds: ["oath", user_pubkey, agent_pubkey, oath_id (u64 LE)].
/// Layout is frozen for backward compatibility with deployed devnet accounts.
#[account]
#[derive(InitSpace)]
pub struct Oath {
    pub user: Pubkey,
    pub agent: Pubkey,
    pub oath_id: u64,
    pub purpose_hash: [u8; 32],
    #[max_len(MAX_PURPOSE_URI_LEN)]
    pub purpose_uri: String,
    pub spend_cap: u64,
    pub spent: u64,
    pub per_tx_cap: u64,
    pub stake_amount: u64,
    pub stake_vault: Pubkey,
    #[max_len(MAX_ALLOWED_ACTION_TYPES)]
    pub allowed_action_types: Vec<ActionType>,
    #[max_len(MAX_ALLOWED_RECIPIENTS)]
    pub allowed_recipients: Vec<Pubkey>,
    pub allowed_domains_hash: [u8; 32],
    pub expiry: i64,
    pub created_at: i64,
    pub status: OathStatus,
    pub action_count: u32,
    pub bump: u8,
    pub vault_bump: u8,
}

impl Oath {
    pub fn is_active(&self, now: i64) -> bool {
        self.status == OathStatus::Active && now < self.expiry
    }

    pub fn is_terminal(&self) -> bool {
        self.status != OathStatus::Active
    }

    pub fn remaining_budget(&self) -> u64 {
        self.spend_cap.saturating_sub(self.spent)
    }
}

/// Singleton protocol configuration PDA.
///
/// PDA seeds: ["config"].
/// Allows governance to rotate the slash oracle, tune keeper fees,
/// enforce a minimum stake, or pause new oath creation.
#[account]
#[derive(InitSpace)]
pub struct ProtocolConfig {
    pub authority: Pubkey,
    pub oracle_pubkey: Pubkey,
    pub keeper_fee_lamports: u64,
    pub min_stake_lamports: u64,
    pub paused: bool,
    pub bump: u8,
}

/// On-chain identity and O(1) reputation ledger for an AI agent.
///
/// PDA seeds: ["agent", agent_pubkey].
#[account]
#[derive(InitSpace)]
pub struct AgentProfile {
    pub agent: Pubkey,
    pub authority: Pubkey,
    #[max_len(MAX_AGENT_NAME_LEN)]
    pub name: String,
    #[max_len(MAX_METADATA_URI_LEN)]
    pub metadata_uri: String,
    pub oaths_created: u64,
    pub oaths_fulfilled: u64,
    pub oaths_slashed: u64,
    pub oaths_revoked: u64,
    pub total_stake_lamports: u64,
    pub total_slashed_lamports: u64,
    pub total_actions_recorded: u64,
    pub registered_at: i64,
    pub bump: u8,
}

/// Cryptographic link between a parent oath and a delegated sub-oath.
///
/// PDA seeds: ["delegation", child_oath_pubkey].
/// Guarantees strict scope narrowing across multi-agent delegation chains.
#[account]
#[derive(InitSpace)]
pub struct DelegationLink {
    pub parent_oath: Pubkey,
    pub child_oath: Pubkey,
    pub delegator: Pubkey,
    pub sub_agent: Pubkey,
    pub depth: u8,
    pub created_at: i64,
    pub bump: u8,
}

/// Immutable on-chain proof of a pre-committed agent action.
///
/// PDA seeds: ["receipt", oath_pubkey, seq (u32 LE)].
/// Enables downstream Solana programs and CPI callers to verify an
/// agent's authorized action with a single account read.
#[account]
#[derive(InitSpace)]
pub struct ActionReceipt {
    pub oath: Pubkey,
    pub seq: u32,
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub domain_hash: [u8; 32],
    pub recorded_at: i64,
    pub bump: u8,
}
