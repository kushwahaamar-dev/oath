use anchor_lang::prelude::*;

use crate::constants::{DELEGATION_SEED, MAX_ALLOWED_RECIPIENTS};
use crate::errors::OathError;
use crate::events::OathExtended;
use crate::state::{load_if_initialized, DelegationLink, Oath, OathStatus};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ExtendOathArgs {
    pub new_expiry: Option<i64>,
    pub new_spend_cap: Option<u64>,
    pub new_per_tx_cap: Option<u64>,
    pub additional_recipients: Vec<Pubkey>,
}

#[derive(Accounts)]
pub struct ExtendOath<'info> {
    pub user: Signer<'info>,

    #[account(
        mut,
        has_one = user @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,

    /// CHECK: this oath's delegation link. It must not exist: the `user` of a
    /// sub-oath is the parent's agent, who must not be able to raise limits
    /// that came from the parent.
    #[account(seeds = [DELEGATION_SEED, oath.key().as_ref()], bump)]
    pub delegation_link: UncheckedAccount<'info>,
}

pub fn handler(ctx: Context<ExtendOath>, args: ExtendOathArgs) -> Result<()> {
    require!(
        load_if_initialized::<DelegationLink>(&ctx.accounts.delegation_link)?.is_none(),
        OathError::DelegatedOath
    );
    let oath = &mut ctx.accounts.oath;
    require!(oath.status == OathStatus::Active, OathError::OathNotActive);

    let now = Clock::get()?.unix_timestamp;
    require!(now < oath.expiry, OathError::OathExpired);
    let mut changed = false;

    if let Some(new_expiry) = args.new_expiry {
        require!(
            new_expiry > oath.expiry && new_expiry > now,
            OathError::InvalidExtension
        );
        oath.expiry = new_expiry;
        changed = true;
    }

    if let Some(new_spend_cap) = args.new_spend_cap {
        require!(new_spend_cap >= oath.spend_cap, OathError::InvalidExtension);
        oath.spend_cap = new_spend_cap;
        changed = true;
    }

    if let Some(new_per_tx_cap) = args.new_per_tx_cap {
        require!(
            new_per_tx_cap >= oath.per_tx_cap && new_per_tx_cap <= oath.spend_cap,
            OathError::InvalidCaps
        );
        oath.per_tx_cap = new_per_tx_cap;
        changed = true;
    }

    for recipient in args.additional_recipients {
        if !oath.allowed_recipients.contains(&recipient) {
            require!(
                oath.allowed_recipients.len() < MAX_ALLOWED_RECIPIENTS,
                OathError::TooManyRecipients
            );
            oath.allowed_recipients.push(recipient);
            changed = true;
        }
    }

    require!(changed, OathError::InvalidExtension);

    emit!(OathExtended {
        oath: oath.key(),
        user: oath.user,
        new_expiry: oath.expiry,
        new_spend_cap: oath.spend_cap,
        new_per_tx_cap: oath.per_tx_cap,
        recipient_count: oath.allowed_recipients.len() as u8,
    });

    Ok(())
}
