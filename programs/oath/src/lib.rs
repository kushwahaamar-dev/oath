//! # Oath Program
//!
//! Spending limits an AI agent cannot get around.
//!
//! A user and an agent sign an `Oath`: who the agent may pay, how much per
//! payment and in total, on which websites, and until when. The user then
//! approves the oath to spend from a token account the user owns, called the
//! purse. The agent's own key cannot move that money. Its only way to spend is
//! `pay`, which checks the oath first, and the token program enforces the
//! approved amount on top. The user can take the money back at any time
//! without this program.
//!
//! The agent also stakes SOL. A judge named in the config can award part or
//! all of it to the user for harm the chain cannot see.

use anchor_lang::prelude::*;

mod chain;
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

    /// Set the judge, keeper fee and minimum stake. Upgrade authority only.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        args: InitializeConfigArgs,
    ) -> Result<()> {
        instructions::initialize_config::handler(ctx, args)
    }

    /// Change the config. Config authority only.
    pub fn update_config(ctx: Context<UpdateConfig>, args: UpdateConfigArgs) -> Result<()> {
        instructions::update_config::handler(ctx, args)
    }

    /// Register or update an agent's public name and record.
    pub fn register_agent(ctx: Context<RegisterAgent>, args: RegisterAgentArgs) -> Result<()> {
        instructions::register_agent::handler(ctx, args)
    }

    /// Create an oath. Both the user and the agent must sign.
    pub fn create_oath(ctx: Context<CreateOath>, args: CreateOathArgs) -> Result<()> {
        instructions::create_oath::handler(ctx, args)
    }

    /// Pay an allowed recipient from the purse.
    pub fn pay<'info>(ctx: Context<'_, '_, 'info, 'info, Pay<'info>>, args: PayArgs) -> Result<()> {
        instructions::pay::handler(ctx, args)
    }

    /// Declare an action the chain cannot perform, such as an API call. Moves
    /// no money. Reverts if the oath does not allow it.
    pub fn record_action(ctx: Context<RecordAction>, args: RecordActionArgs) -> Result<()> {
        instructions::record_action::handler(ctx, args)
    }

    /// `record_action` plus an `ActionReceipt` account other programs can read.
    pub fn record_action_with_receipt(
        ctx: Context<RecordActionWithReceipt>,
        args: RecordActionWithReceiptArgs,
    ) -> Result<()> {
        instructions::record_action_with_receipt::handler(ctx, args)
    }

    /// The user raises caps, extends expiry or adds recipients. Root oaths only.
    pub fn extend_oath(ctx: Context<ExtendOath>, args: ExtendOathArgs) -> Result<()> {
        instructions::extend_oath::handler(ctx, args)
    }

    /// Give a sub-agent a narrower oath, with its budget taken from this one.
    pub fn delegate_oath(
        ctx: Context<DelegateOath>,
        args: CreateOathArgs,
        domains_proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        instructions::delegate_oath::handler(ctx, args, domains_proof)
    }

    /// Return a finished sub-oath's unspent budget to its parent. Permissionless.
    pub fn settle_delegation(ctx: Context<SettleDelegation>) -> Result<()> {
        instructions::settle_delegation::handler(ctx)
    }

    /// Mark a sub-oath revoked once its parent has ended. Permissionless.
    pub fn cascade_revoke_delegated(ctx: Context<CascadeRevokeDelegated>) -> Result<()> {
        instructions::cascade_revoke_delegated::handler(ctx)
    }

    /// The user ends the oath now. The stake returns to the agent.
    pub fn revoke_oath(ctx: Context<RevokeOath>) -> Result<()> {
        instructions::revoke_oath::handler(ctx)
    }

    /// Carry out the judge's signed ruling on the agent's stake. Permissionless.
    pub fn slash(ctx: Context<Slash>, args: SlashArgs) -> Result<()> {
        instructions::slash::handler(ctx, args)
    }

    /// The user confirms the job is done. The stake returns to the agent.
    pub fn fulfill_oath(ctx: Context<FulfillOath>) -> Result<()> {
        instructions::fulfill_oath::handler(ctx)
    }

    /// Return the stake once the oath has expired and the claim window has
    /// passed. Permissionless.
    pub fn expire_oath(ctx: Context<ExpireOath>) -> Result<()> {
        instructions::expire_oath::handler(ctx)
    }

    /// Reclaim the rent of a finished oath after its expiry.
    pub fn close_oath(ctx: Context<CloseOath>) -> Result<()> {
        instructions::close_oath::handler(ctx)
    }
}
