use anchor_lang::prelude::*;

use crate::constants::{CLAIM_WINDOW_SECS, VAULT_SEED};
use crate::errors::OathError;
use crate::events::OathExpiredEvent;
use crate::state::{Oath, OathStatus};
use crate::vault;

/// Anyone can return the stake to the agent once the oath has expired and the
/// judge's claim window has passed. The caller earns the fee the oath names.
#[derive(Accounts)]
pub struct ExpireOath<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,

    #[account(
        mut,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,

    /// CHECK: stake destination, pinned via `has_one = agent`.
    #[account(mut)]
    pub agent: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, oath.key().as_ref()],
        bump = oath.vault_bump,
    )]
    pub stake_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<ExpireOath>) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    require!(oath.status == OathStatus::Active, OathError::OathNotActive);

    let now = Clock::get()?.unix_timestamp;
    require!(now >= oath.expiry, OathError::OathNotExpired);
    require!(
        now >= oath.expiry.saturating_add(CLAIM_WINDOW_SECS),
        OathError::ClaimWindowOpen
    );

    // An empty wallet cannot take less than its rent. If the fee would leave the
    // agent with too little, there is no fee.
    let staked = ctx.accounts.stake_vault.lamports();
    let keeper_fee =
        if vault::can_receive(&ctx.accounts.agent, staked.saturating_sub(oath.keeper_fee))? {
            oath.keeper_fee
        } else {
            0
        };
    vault::pay_out(
        &ctx.accounts.stake_vault,
        &ctx.accounts.keeper,
        &ctx.accounts.system_program,
        keeper_fee,
        oath,
    )?;
    let returned = vault::return_stake(
        &ctx.accounts.stake_vault,
        &ctx.accounts.agent,
        &ctx.accounts.system_program,
        oath,
    )?;
    oath.status = OathStatus::Expired;

    emit!(OathExpiredEvent {
        oath: oath.key(),
        returned_to_agent: returned,
        keeper_fee,
    });

    Ok(())
}
