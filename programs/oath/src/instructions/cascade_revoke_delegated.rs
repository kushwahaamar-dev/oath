use anchor_lang::prelude::*;

use crate::constants::{DELEGATION_SEED, VAULT_SEED};
use crate::errors::OathError;
use crate::events::DelegationCascadeRevoked;
use crate::state::{DelegationLink, Oath, OathStatus};
use crate::vault;

/// Permissionless cascading kill-switch for recursive sub-oaths.
///
/// Whenever a parent oath is no longer active (Revoked, Slashed,
/// Fulfilled, Expired, or past its expiry timestamp), anyone can call
/// this instruction to immediately revoke its delegated child sub-oath
/// and return the sub-agent's staked collateral.
#[derive(Accounts)]
pub struct CascadeRevokeDelegated<'info> {
    pub caller: Signer<'info>,

    pub parent_oath: Account<'info, Oath>,

    #[account(
        mut,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub child_oath: Account<'info, Oath>,

    #[account(
        seeds = [DELEGATION_SEED, child_oath.key().as_ref()],
        bump = delegation_link.bump,
        constraint = delegation_link.parent_oath == parent_oath.key() @ OathError::InvalidDelegationLink,
        constraint = delegation_link.child_oath == child_oath.key() @ OathError::InvalidDelegationLink,
    )]
    pub delegation_link: Account<'info, DelegationLink>,

    /// CHECK: receives the sub-agent's returned stake; pinned via `has_one = agent` on `child_oath`.
    #[account(mut)]
    pub agent: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, child_oath.key().as_ref()],
        bump = child_oath.vault_bump,
    )]
    pub child_stake_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<CascadeRevokeDelegated>) -> Result<()> {
    let parent = &ctx.accounts.parent_oath;
    let child = &mut ctx.accounts.child_oath;
    let now = Clock::get()?.unix_timestamp;

    require!(child.status == OathStatus::Active, OathError::OathNotActive);
    require!(
        !parent.is_active(now),
        OathError::ParentOathStillActive
    );

    let to_return = ctx.accounts.child_stake_vault.lamports();
    let child_key = child.key();
    let vault_bump = child.vault_bump;

    vault::drain_vault(
        &ctx.accounts.child_stake_vault,
        &ctx.accounts.agent.to_account_info(),
        &ctx.accounts.system_program,
        to_return,
        &child_key,
        vault_bump,
    )?;

    child.status = OathStatus::Revoked;

    emit!(DelegationCascadeRevoked {
        parent_oath: parent.key(),
        child_oath: child.key(),
        caller: ctx.accounts.caller.key(),
        returned_to_sub_agent: to_return,
    });

    Ok(())
}
