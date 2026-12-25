use anchor_lang::prelude::*;

use crate::constants::{
    MAX_AGENT_NAME_LEN, MAX_ALLOWED_ACTION_TYPES, MAX_ALLOWED_RECIPIENTS, MAX_METADATA_URI_LEN,
    MAX_PURPOSE_URI_LEN,
};
use crate::errors::OathError;

/// What an agent may do. `Delegate` lets it hire sub-agents, so an oath without
/// it cannot have any below it.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum ActionType {
    Payment,
    DataRead,
    ApiCall,
    TokenTransfer,
    Signature,
    MultimodalInput,
    Delegate,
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

    /// Validate status, expiry, action type, recipient, value positivity, and caps.
    /// Returns the updated cumulative `spent` value on success.
    pub fn validate_action_scope(
        &self,
        now: i64,
        action_type: ActionType,
        recipient: Pubkey,
        amount: u64,
    ) -> Result<u64> {
        require!(self.status == OathStatus::Active, OathError::OathNotActive);
        require!(now < self.expiry, OathError::OathExpired);
        if matches!(action_type, ActionType::Payment | ActionType::TokenTransfer) {
            require!(amount > 0, OathError::ZeroAmount);
        }
        require!(
            self.allowed_action_types.contains(&action_type),
            OathError::UnauthorizedActionType
        );
        require!(
            self.allowed_recipients.contains(&recipient),
            OathError::RecipientNotAllowed
        );
        require!(amount <= self.per_tx_cap, OathError::PerTxCapExceeded);
        let new_spent = self
            .spent
            .checked_add(amount)
            .ok_or(OathError::MathOverflow)?;
        require!(new_spent <= self.spend_cap, OathError::SpendCapExceeded);
        Ok(new_spent)
    }
}

/// Reads a program-owned PDA that the caller must always pass. An address that
/// is still system-owned was never initialized, which yields `None`; a caller
/// cannot hide an initialized account by leaving it out.
pub fn load_if_initialized<T: AccountDeserialize>(info: &AccountInfo) -> Result<Option<T>> {
    if info.owner == &anchor_lang::system_program::ID {
        return Ok(None);
    }
    require_keys_eq!(
        *info.owner,
        crate::ID,
        anchor_lang::error::ErrorCode::AccountOwnedByWrongProgram
    );
    let data = info.try_borrow_data()?;
    Ok(Some(T::try_deserialize(&mut &data[..])?))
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

impl ProtocolConfig {
    pub fn check_new_stake(&self, stake_amount: u64) -> Result<()> {
        require!(!self.paused, OathError::ProtocolPaused);
        require!(
            stake_amount >= self.min_stake_lamports,
            OathError::StakeBelowMinimum
        );
        Ok(())
    }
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

/// Updates the agent's public record, if it ever registered one. The profile
/// address is always passed, so nobody can leave a slash off the record.
pub fn update_profile(
    info: &AccountInfo,
    change: impl FnOnce(&mut AgentProfile) -> Option<()>,
) -> Result<()> {
    let Some(mut profile) = load_if_initialized::<AgentProfile>(info)? else {
        return Ok(());
    };
    change(&mut profile).ok_or(OathError::MathOverflow)?;
    let mut data = info.try_borrow_mut_data()?;
    let mut writer: &mut [u8] = &mut data;
    profile.try_serialize(&mut writer)
}

/// Adds to a counter, or returns `None` on overflow.
pub fn bump(counter: &mut u64, by: u64) -> Option<()> {
    *counter = counter.checked_add(by)?;
    Some(())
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
