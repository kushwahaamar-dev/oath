use anchor_lang::prelude::*;

use crate::state::{ActionType, Oath};

#[event]
pub struct OathCreated {
    pub oath: Pubkey,
    pub user: Pubkey,
    pub agent: Pubkey,
    pub oath_id: u64,
    pub spend_cap: u64,
    pub per_tx_cap: u64,
    pub stake_amount: u64,
    pub expiry: i64,
    pub purpose_hash: [u8; 32],
}

impl OathCreated {
    pub fn new(key: Pubkey, oath: &Oath) -> Self {
        Self {
            oath: key,
            user: oath.user,
            agent: oath.agent,
            oath_id: oath.oath_id,
            spend_cap: oath.spend_cap,
            per_tx_cap: oath.per_tx_cap,
            stake_amount: oath.stake_amount,
            expiry: oath.expiry,
            purpose_hash: oath.purpose_hash,
        }
    }
}

#[event]
pub struct ActionRecorded {
    pub oath: Pubkey,
    pub seq: u32,
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub spent_after: u64,
    pub domain_hash: [u8; 32],
}

#[event]
pub struct PaymentMade {
    pub oath: Pubkey,
    pub root_oath: Pubkey,
    pub seq: u32,
    pub recipient: Pubkey,
    pub mint: Pubkey,
    pub amount: u64,
    pub spent_after: u64,
    pub domain_hash: [u8; 32],
}

#[event]
pub struct DelegationSettled {
    pub parent_oath: Pubkey,
    pub child_oath: Pubkey,
    pub returned_budget: u64,
}

#[event]
pub struct OathRevoked {
    pub oath: Pubkey,
    pub user: Pubkey,
    pub returned_to_agent: u64,
}

#[event]
pub struct OathSlashed {
    pub oath: Pubkey,
    pub slasher: Pubkey,
    pub awarded_to_user: u64,
    pub returned_to_agent: u64,
    pub evidence_hash: [u8; 32],
}

#[event]
pub struct OathFulfilled {
    pub oath: Pubkey,
    pub returned_to_agent: u64,
}

#[event]
pub struct OathExpiredEvent {
    pub oath: Pubkey,
    pub returned_to_agent: u64,
    pub keeper_fee: u64,
}

#[event]
pub struct OathExtended {
    pub oath: Pubkey,
    pub user: Pubkey,
    pub new_expiry: i64,
    pub new_spend_cap: u64,
    pub new_per_tx_cap: u64,
    pub recipient_count: u8,
}

#[event]
pub struct OathDelegated {
    pub parent_oath: Pubkey,
    pub child_oath: Pubkey,
    pub delegator: Pubkey,
    pub sub_agent: Pubkey,
    pub depth: u8,
    pub spend_cap: u64,
    pub expiry: i64,
}

#[event]
pub struct OathClosed {
    pub oath: Pubkey,
    pub user: Pubkey,
}

#[event]
pub struct ConfigUpdated {
    pub authority: Pubkey,
    pub oracle_pubkey: Pubkey,
    pub keeper_fee_lamports: u64,
    pub min_stake_lamports: u64,
    pub paused: bool,
}

#[event]
pub struct AgentRegistered {
    pub agent: Pubkey,
    pub authority: Pubkey,
    pub name: String,
    pub metadata_uri: String,
}

#[event]
pub struct ActionReceiptCreated {
    pub receipt: Pubkey,
    pub oath: Pubkey,
    pub seq: u32,
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub domain_hash: [u8; 32],
}

#[event]
pub struct DelegationCascadeRevoked {
    pub parent_oath: Pubkey,
    pub child_oath: Pubkey,
    pub caller: Pubkey,
    pub returned_to_sub_agent: u64,
}
