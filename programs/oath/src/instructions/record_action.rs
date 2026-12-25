use anchor_lang::prelude::*;

use crate::chain::act;
use crate::errors::OathError;
use crate::events::ActionRecorded;
use crate::state::{Action, ActionType, Oath};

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
///
/// Remaining accounts, for a sub-oath only: every oath above it, from its
/// parent up to the root.
#[derive(Accounts)]
pub struct RecordAction<'info> {
    pub agent: Signer<'info>,

    #[account(
        mut,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,
}

pub fn handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, RecordAction<'info>>,
    args: RecordActionArgs,
) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    let (_, domain_hash) = act(
        oath,
        ctx.remaining_accounts,
        Clock::get()?.unix_timestamp,
        &Action {
            kind: args.action_type,
            recipient: args.recipient,
            amount: args.amount,
            domain: &args.domain,
            domain_proof: &args.merkle_proof,
        },
    )?;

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
