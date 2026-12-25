use anchor_lang::prelude::*;

use crate::constants::VAULT_SEED;
use crate::errors::OathError;
use crate::events::OathClosed;
use crate::state::Oath;
use crate::vault;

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

    // Anyone can donate lamports to the vault address; return them to the
    // user so a stray transfer cannot block closing.
    vault::drain_vault(
        &ctx.accounts.stake_vault,
        &ctx.accounts.user.to_account_info(),
        &ctx.accounts.system_program,
        ctx.accounts.stake_vault.lamports(),
        &oath.key(),
        oath.vault_bump,
    )?;

    emit!(OathClosed {
        oath: oath.key(),
        user: oath.user,
    });

    Ok(())
}
