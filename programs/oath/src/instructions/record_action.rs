use anchor_lang::prelude::*;

use crate::errors::OathError;
use crate::events::ActionRecorded;
use crate::merkle::check_domain;
use crate::state::{ActionType, Oath};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordActionArgs {
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    /// Bare domain for this action, for example `api.example.com`. May be
    /// empty when the oath has no website limit.
    pub domain: String,
    pub merkle_proof: Vec<[u8; 32]>,
}

/// The agent declares something the chain cannot do for it, such as an API
/// call. This checks the declaration against the oath and counts it. It moves
/// no money; `pay` does that.
#[derive(Accounts)]
pub struct RecordAction<'info> {
    pub agent: Signer<'info>,

    #[account(
        mut,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,
}

pub fn handler(ctx: Context<RecordAction>, args: RecordActionArgs) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    let now = Clock::get()?.unix_timestamp;

    oath.spent = oath.validate_action_scope(now, args.action_type, args.recipient, args.amount)?;
    let domain_hash = check_domain(oath.allowed_domains_hash, &args.domain, &args.merkle_proof)?;
    oath.action_count = oath
        .action_count
        .checked_add(1)
        .ok_or(OathError::MathOverflow)?;

    emit!(ActionRecorded {
        oath: oath.key(),
        seq: oath.action_count,
        action_type: args.action_type,
        recipient: args.recipient,
        amount: args.amount,
        spent_after: oath.spent,
        domain_hash,
    });

    Ok(())
}
