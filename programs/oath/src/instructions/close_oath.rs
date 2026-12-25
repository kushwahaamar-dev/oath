use anchor_lang::prelude::*;

use crate::constants::{DELEGATION_SEED, VAULT_SEED};
use crate::errors::OathError;
use crate::events::OathClosed;
use crate::state::{load_if_initialized, DelegationLink, Oath};
use crate::vault;

/// Reclaim the rent of a finished oath.
///
/// The address could be used again by a new oath with the same id, so nothing
/// that still works may point at it. After expiry every sub-oath below it has
/// expired too, and a sub-oath must be settled first, which closes its link.
#[derive(Accounts)]
pub struct CloseOath<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        close = user,
        has_one = user @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,

    #[account(
        mut,
        seeds = [VAULT_SEED, oath.key().as_ref()],
        bump = oath.vault_bump,
    )]
    pub stake_vault: SystemAccount<'info>,

    /// CHECK: this oath's delegation link PDA; must be closed.
    #[account(seeds = [DELEGATION_SEED, oath.key().as_ref()], bump)]
    pub delegation_link: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<CloseOath>) -> Result<()> {
    let oath = &ctx.accounts.oath;
    require!(oath.is_terminal(), OathError::OathNotTerminal);
    require!(
        Clock::get()?.unix_timestamp >= oath.expiry
            && load_if_initialized::<DelegationLink>(&ctx.accounts.delegation_link)?.is_none(),
        OathError::OathStillReferenced
    );

    // A stake its agent could not take, or coins a stranger sent.
    vault::pay_out(
        &ctx.accounts.stake_vault,
        &ctx.accounts.user,
        &ctx.accounts.system_program,
        ctx.accounts.stake_vault.lamports(),
        oath,
    )?;

    emit!(OathClosed {
        oath: oath.key(),
        user: oath.user,
    });

    Ok(())
}
