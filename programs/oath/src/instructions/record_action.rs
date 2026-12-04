use anchor_lang::prelude::*;

use crate::constants::{MAX_DOMAIN_LEN, MAX_DOMAIN_SET_LEN};
use crate::errors::OathError;
use crate::events::ActionRecorded;
use crate::state::{ActionType, Oath, OathStatus};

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

    // Status + expiry gates come first — they're the cheapest to fail
    // fast and also the most common cause of expected reverts.
    require!(oath.status == OathStatus::Active, OathError::OathNotActive);
    require!(now < oath.expiry, OathError::OathExpired);
    // A payment that moves nothing is not a payment. Reads and API calls
    // are allowed to record a zero amount.
    let moves_value = matches!(
        args.action_type,
        ActionType::Payment | ActionType::TokenTransfer
    );
    if moves_value {
        require!(args.amount > 0, OathError::ZeroAmount);
    }

    // Scope checks.
    require!(
        oath.allowed_action_types.contains(&args.action_type),
        OathError::UnauthorizedActionType
    );
    require!(
        oath.allowed_recipients.contains(&args.recipient),
        OathError::RecipientNotAllowed
    );

    // Cap checks. Per-tx cap first (cheaper to evaluate), then
    // cumulative.
    require!(args.amount <= oath.per_tx_cap, OathError::PerTxCapExceeded);
    let new_spent = oath
        .spent
        .checked_add(args.amount)
        .ok_or(OathError::MathOverflow)?;
    require!(new_spent <= oath.spend_cap, OathError::SpendCapExceeded);

    enforce_domain(oath, &args.domain, &args.domain_set)?;

    // INVARIANT: spent <= spend_cap. Enforced by the check above.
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
