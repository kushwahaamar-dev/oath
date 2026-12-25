use anchor_lang::prelude::*;

use crate::constants::VAULT_SEED;
use crate::errors::OathError;
use crate::events::OathClosed;
use crate::state::Oath;
use crate::vault;

/// Reclaim the rent of an ended oath. Settle a sub-oath first, or its parent
/// never gets back the budget it did not spend.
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

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<CloseOath>) -> Result<()> {
    let oath = &ctx.accounts.oath;
    require!(oath.is_terminal(), OathError::OathNotTerminal);
    require!(
        !Oath::id_is_current(oath.oath_id, Clock::get()?.unix_timestamp),
        OathError::TooSoonToClose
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
