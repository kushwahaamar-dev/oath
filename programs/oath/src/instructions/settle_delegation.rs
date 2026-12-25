use anchor_lang::prelude::*;

use crate::constants::DELEGATION_SEED;
use crate::errors::OathError;
use crate::events::DelegationSettled;
use crate::state::{load_if_initialized, DelegationLink, Oath};

/// Once a sub-oath has ended, give the part of its budget it never spent back
/// to its parent and close the link. Anyone can call this.
#[derive(Accounts)]
pub struct SettleDelegation<'info> {
    /// CHECK: pinned by `has_one`. It may already be closed, which is why it is
    /// read with `load_if_initialized`.
    #[account(mut)]
    pub parent_oath: UncheckedAccount<'info>,

    pub child_oath: Box<Account<'info, Oath>>,

    #[account(
        mut,
        close = delegator,
        seeds = [DELEGATION_SEED, child_oath.key().as_ref()],
        bump = delegation_link.bump,
        has_one = parent_oath @ OathError::InvalidDelegationLink,
        has_one = delegator @ OathError::InvalidDelegationLink,
    )]
    pub delegation_link: Account<'info, DelegationLink>,

    /// CHECK: paid the link's rent and gets it back; pinned by `has_one`.
    #[account(mut)]
    pub delegator: UncheckedAccount<'info>,
}

pub fn handler(ctx: Context<SettleDelegation>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let child = &ctx.accounts.child_oath;
    require!(!child.is_active(now), OathError::DelegationStillActive);

    let unspent = child.remaining_budget();
    let info = &ctx.accounts.parent_oath;
    if let Some(mut parent) = load_if_initialized::<Oath>(info)? {
        // Skip a parent that was closed and created again: this child's budget
        // came out of the earlier oath.
        if ctx.accounts.delegation_link.created_at >= parent.created_at {
            parent.spent = parent
                .spent
                .checked_sub(unspent)
                .ok_or(OathError::MathOverflow)?;
            let mut data = info.try_borrow_mut_data()?;
            let mut writer: &mut [u8] = &mut data;
            parent.try_serialize(&mut writer)?;
        }
    }

    emit!(DelegationSettled {
        parent_oath: info.key(),
        child_oath: child.key(),
        returned_budget: unspent,
    });

    Ok(())
}
