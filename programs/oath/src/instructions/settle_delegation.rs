use anchor_lang::prelude::*;

use crate::errors::OathError;
use crate::events::DelegationSettled;
use crate::state::Oath;

/// Once a sub-oath is over, give the budget it never spent back to its parent.
/// Anyone can call this, and call it again when more comes back from below.
#[derive(Accounts)]
pub struct SettleDelegation<'info> {
    #[account(mut, address = child_oath.parent @ OathError::BrokenDelegationChain)]
    pub parent_oath: Account<'info, Oath>,

    #[account(mut)]
    pub child_oath: Account<'info, Oath>,
}

pub fn handler(ctx: Context<SettleDelegation>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let parent = &mut ctx.accounts.parent_oath;
    let child = &mut ctx.accounts.child_oath;
    require!(
        !child.is_active(now) || !parent.is_active(now),
        OathError::DelegationStillActive
    );

    let unspent = child.remaining_budget();
    let amount = unspent
        .checked_sub(child.returned)
        .ok_or(OathError::MathOverflow)?;
    parent.spent = parent
        .spent
        .checked_sub(amount)
        .ok_or(OathError::MathOverflow)?;
    child.returned = unspent;

    emit!(DelegationSettled {
        parent_oath: parent.key(),
        child_oath: child.key(),
        returned_budget: amount,
    });

    Ok(())
}
