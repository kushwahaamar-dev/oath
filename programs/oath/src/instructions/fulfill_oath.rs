use anchor_lang::prelude::*;

use crate::constants::{AGENT_SEED, VAULT_SEED};
use crate::errors::OathError;
use crate::events::OathFulfilled;
use crate::state::{bump, update_profile, Oath, OathStatus};
use crate::vault;

#[derive(Accounts)]
pub struct FulfillOath<'info> {
    pub user: Signer<'info>,

    #[account(
        mut,
        has_one = user @ OathError::UnauthorizedSigner,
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

    /// CHECK: the agent's profile PDA, always passed so the outcome cannot be
    /// left off its record; updated only if it was registered.
    #[account(mut, seeds = [AGENT_SEED, oath.agent.as_ref()], bump)]
    pub agent_profile: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<FulfillOath>) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    require!(oath.status == OathStatus::Active, OathError::OathNotActive);

    let returned = vault::return_stake(
        &ctx.accounts.stake_vault,
        &ctx.accounts.agent,
        &ctx.accounts.system_program,
        oath,
    )?;
    oath.status = OathStatus::Fulfilled;

    let actions = u64::from(oath.action_count);
    update_profile(&ctx.accounts.agent_profile, |p| {
        bump(&mut p.oaths_fulfilled, 1)?;
        bump(&mut p.total_actions_recorded, actions)
    })?;

    emit!(OathFulfilled {
        oath: oath.key(),
        returned_to_agent: returned,
    });

    Ok(())
}
