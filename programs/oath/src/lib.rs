//! # Oath Program
//!
//! On-chain primitive for pre-commitment and enforcement of AI agent
//! behavior. Each `Oath` is a PDA that records a user's authorization
//! of a specific agent to take specific actions, bounded by caps,
//! whitelists, Merkle domain roots, and expiry, backed by agent-staked
//! SOL. Violations are slashed; fulfillment returns the stake.

use anchor_lang::prelude::*;

mod constants;
mod errors;
mod events;
mod instructions;
mod merkle;
mod state;
mod vault;

pub use constants::*;
pub use errors::*;
pub use events::*;
pub use state::*;

use instructions::*;

declare_id!("2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy");

#[program]
pub mod oath {
    use super::*;

    /// Initialize singleton protocol configuration (authority, oracle, keeper fee).
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        args: InitializeConfigArgs,
    ) -> Result<()> {
        instructions::initialize_config::handler(ctx, args)
    }

    /// Update singleton protocol configuration (authority-only).
    pub fn update_config(ctx: Context<UpdateConfig>, args: UpdateConfigArgs) -> Result<()> {
        instructions::update_config::handler(ctx, args)
    }

    /// Register or update an on-chain AgentProfile identity and reputation PDA.
    pub fn register_agent(ctx: Context<RegisterAgent>, args: RegisterAgentArgs) -> Result<()> {
        instructions::register_agent::handler(ctx, args)
    }

    /// Create a new oath. Both the user and the agent must sign.
    pub fn create_oath(ctx: Context<CreateOath>, args: CreateOathArgs) -> Result<()> {
        instructions::create_oath::handler(ctx, args)
    }

    /// Pre-commit an intended agent action. Reverts on scope or cap violation.
    pub fn record_action(ctx: Context<RecordAction>, args: RecordActionArgs) -> Result<()> {
        instructions::record_action::handler(ctx, args)
    }

    /// Pre-commit an intended agent action with on-chain SHA-256 Merkle domain verification.
    pub fn record_action_with_domain(
        ctx: Context<RecordActionWithDomain>,
        args: RecordActionWithDomainArgs,
    ) -> Result<()> {
        instructions::record_action_with_domain::handler(ctx, args)
    }

    /// Pre-commit an intended agent action and mint an immutable on-chain ActionReceipt PDA.
    pub fn record_action_with_receipt(
        ctx: Context<RecordActionWithReceipt>,
        args: RecordActionWithReceiptArgs,
    ) -> Result<()> {
        instructions::record_action_with_receipt::handler(ctx, args)
    }

    /// User-signed extension of expiry, spend caps, or whitelisted recipients.
    pub fn extend_oath(ctx: Context<ExtendOath>, args: ExtendOathArgs) -> Result<()> {
        instructions::extend_oath::handler(ctx, args)
    }

    /// Delegate a strictly narrower recursive sub-oath from an authorized agent to a sub-agent.
    pub fn delegate_oath(ctx: Context<DelegateOath>, args: CreateOathArgs) -> Result<()> {
        instructions::delegate_oath::handler(ctx, args)
    }

    /// Permissionless cascading revocation of a delegated sub-oath once its parent oath is inactive.
    pub fn cascade_revoke_delegated(ctx: Context<CascadeRevokeDelegated>) -> Result<()> {
        instructions::cascade_revoke_delegated::handler(ctx)
    }

    /// User-initiated revocation. Status -> Revoked and stake returns to agent.
    pub fn revoke_oath(ctx: Context<RevokeOath>) -> Result<()> {
        instructions::revoke_oath::handler(ctx)
    }

    /// Permissionless slash with oracle Ed25519 attestation. Moves full vault to user.
    pub fn slash(ctx: Context<Slash>, args: SlashArgs) -> Result<()> {
        instructions::slash::handler(ctx, args)
    }

    /// User-initiated happy-path close. Stake returns to agent.
    pub fn fulfill_oath(ctx: Context<FulfillOath>) -> Result<()> {
        instructions::fulfill_oath::handler(ctx)
    }

    /// Permissionless expiry settlement after expiry timestamp.
    pub fn expire_oath(ctx: Context<ExpireOath>) -> Result<()> {
        instructions::expire_oath::handler(ctx)
    }

    /// User-initiated rent reclamation on terminal oaths with empty vaults.
    pub fn close_oath(ctx: Context<CloseOath>) -> Result<()> {
        instructions::close_oath::handler(ctx)
    }
}
