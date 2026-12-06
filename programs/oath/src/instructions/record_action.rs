use anchor_lang::prelude::*;

use crate::constants::{MAX_DOMAIN_LEN, MAX_DOMAIN_SET_LEN};
use crate::errors::OathError;
use crate::events::ActionRecorded;
use crate::state::{ActionType, Oath};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordActionArgs {
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    /// Bare domain for this action, for example `api.example.com`.
    /// Empty when the oath committed a zero domain hash.
    pub domain: String,
    /// Exact preimage of `allowed_domains_hash`: the sorted domains joined by `,`.
    pub domain_set: String,
}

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

    let new_spent = oath.validate_action_scope(now, args.action_type, args.recipient, args.amount)?;
    enforce_domain(oath, &args.domain, &args.domain_set)?;

    // INVARIANT: spent <= spend_cap. Enforced by `validate_action_scope`.
    oath.spent = new_spent;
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
    });

    Ok(())
}

fn enforce_domain(oath: &Oath, domain: &str, domain_set: &str) -> Result<()> {
    if oath.allowed_domains_hash == [0u8; 32] {
        return Ok(());
    }
    require!(
        domain_set.len() <= MAX_DOMAIN_SET_LEN,
        OathError::DomainSetMismatch
    );
    require!(domain.len() <= MAX_DOMAIN_LEN, OathError::DomainNotAllowed);
    let digest = anchor_lang::solana_program::hash::hash(domain_set.as_bytes()).to_bytes();
    require!(
        digest == oath.allowed_domains_hash,
        OathError::DomainSetMismatch
    );
    require!(
        !domain.is_empty() && domain_set.split(',').any(|entry| entry == domain),
        OathError::DomainNotAllowed
    );
    Ok(())
}
