use anchor_lang::prelude::*;

use crate::constants::{CLAIM_WINDOW_SECS, CONFIG_SEED, VAULT_SEED};
use crate::errors::OathError;
use crate::events::OathExpiredEvent;
use crate::state::{load_if_initialized, Oath, OathStatus, ProtocolConfig};
use crate::vault;

/// Anyone can return the stake to the agent once the oath has expired and the
/// judge's claim window has passed. The caller earns the configured fee.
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

    /// CHECK: the config PDA, read with `load_if_initialized`.
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: UncheckedAccount<'info>,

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

    let vault_balance = ctx.accounts.stake_vault.lamports();
    let keeper_fee = load_if_initialized::<ProtocolConfig>(&ctx.accounts.config)?
        .map_or(0, |c| c.keeper_fee_lamports)
        .min(vault_balance);
    let to_agent = vault_balance.saturating_sub(keeper_fee);

    for (to, amount) in [
        (ctx.accounts.agent.as_ref(), to_agent),
        (ctx.accounts.keeper.as_ref(), keeper_fee),
    ] {
        vault::pay_out(
            &ctx.accounts.stake_vault,
            to,
            &ctx.accounts.system_program,
            amount,
            oath,
        )?;
    }
    oath.status = OathStatus::Expired;

    emit!(OathExpiredEvent {
        oath: oath.key(),
        returned_to_agent: to_agent,
        keeper_fee,
    });

    Ok(())
}
