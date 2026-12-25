use anchor_lang::prelude::*;

use crate::constants::{
    ID_WINDOW_SECS, MAX_AGENT_NAME_LEN, MAX_ALLOWED_ACTION_TYPES, MAX_ALLOWED_RECIPIENTS,
    MAX_METADATA_URI_LEN, MAX_PURPOSE_URI_LEN, MIN_STAKE_PER_KEEPER_FEE,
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
/// Fields are only ever added at the end. Older accounts end in unused zero
/// bytes, so they read as if the new field were zero.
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
    /// What whoever settles this oath after expiry earns from the stake. Fixed
    /// when both sides sign, so raising the fee later changes nothing here.
    pub keeper_fee: u64,
    /// The oath this one was carved out of, or zero if a user signed it.
    pub parent: Pubkey,
    /// How many oaths are above this one.
    pub depth: u8,
    /// How much of its unspent budget has gone back to its parent.
    pub returned: u64,
}

impl Oath {
    pub fn is_active(&self, now: i64) -> bool {
        self.status == OathStatus::Active && now < self.expiry
    }

    pub fn is_terminal(&self) -> bool {
        self.status != OathStatus::Active
    }

    pub fn is_sub_oath(&self) -> bool {
        self.parent != Pubkey::default()
    }

    pub fn id_is_current(oath_id: u64, now: i64) -> bool {
        (oath_id / 1000).abs_diff(now as u64) <= ID_WINDOW_SECS
    }

    pub fn remaining_budget(&self) -> u64 {
        self.spend_cap.saturating_sub(self.spent)
    }

    /// Whether this oath, by itself, allows an action. Returns what it will
    /// have spent afterwards.
    pub fn check(&self, now: i64, action: &Action) -> Result<u64> {
        require!(self.status == OathStatus::Active, OathError::OathNotActive);
        require!(now < self.expiry, OathError::OathExpired);
        if matches!(action.kind, ActionType::Payment | ActionType::TokenTransfer) {
            require!(action.amount > 0, OathError::ZeroAmount);
        }
        require!(
            self.allowed_action_types.contains(&action.kind),
            OathError::UnauthorizedActionType
        );
        require!(
            self.allowed_recipients.contains(&action.recipient),
            OathError::RecipientNotAllowed
        );
        require!(
            action.amount <= self.per_tx_cap,
            OathError::PerTxCapExceeded
        );
        let spent = self
            .spent
            .checked_add(action.amount)
            .ok_or(OathError::MathOverflow)?;
        require!(spent <= self.spend_cap, OathError::SpendCapExceeded);
        Ok(spent)
    }
}

/// Something an agent wants to do.
pub struct Action<'a> {
    pub kind: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub domain: &'a str,
    pub domain_proof: &'a [[u8; 32]],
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

/// The one settings account of this deployment. Its authority names the judge,
/// sets the keeper fee and minimum stake for new oaths, and can pause them.
///
/// PDA seeds: ["config"].
#[account]
#[derive(InitSpace)]
pub struct ProtocolConfig {
    pub authority: Pubkey,
    pub oracle_pubkey: Pubkey,
    pub keeper_fee_lamports: u64,
    pub min_stake_lamports: u64,
    pub paused: bool,
    pub bump: u8,
    /// Part of every ruling, so one signed for this deployment is worth nothing
    /// on another that has the same program address and the same judge.
    pub initialized_at: i64,
}

impl ProtocolConfig {
    /// Checks a new oath against the settings, if there are any, and returns
    /// the keeper fee it will carry.
    pub fn accept_stake(config: &AccountInfo, stake_amount: u64) -> Result<u64> {
        let Some(config) = load_if_initialized::<Self>(config)? else {
            return Ok(0);
        };
        require!(!config.paused, OathError::ProtocolPaused);
        require!(
            stake_amount >= config.min_stake_lamports,
            OathError::StakeBelowMinimum
        );
        Ok(config
            .keeper_fee_lamports
            .min(stake_amount / MIN_STAKE_PER_KEEPER_FEE))
    }
}

/// An agent's public name and how its oaths ended.
///
/// Nothing here proves an agent is good: one person can hold both keys of an
/// oath and fulfill it. Only the bad counts cost something to get rid of.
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
