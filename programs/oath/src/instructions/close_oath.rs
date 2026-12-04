use anchor_lang::prelude::*;

use crate::constants::VAULT_SEED;
use crate::errors::OathError;
use crate::events::OathClosed;
use crate::state::Oath;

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
        seeds = [VAULT_SEED, oath.key().as_ref()],
        bump = oath.vault_bump,
    )]
    pub stake_vault: SystemAccount<'info>,
}

pub fn handler(ctx: Context<CloseOath>) -> Result<()> {
    let oath = &ctx.accounts.oath;
    require!(oath.is_terminal(), OathError::OathNotTerminal);
    require!(
        ctx.accounts.stake_vault.lamports() == 0,
        OathError::VaultNotEmpty
    );

    emit!(OathClosed {
        oath: oath.key(),
        user: oath.user,
    });

    Ok(())
}
