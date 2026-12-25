use anchor_lang::prelude::*;

use crate::constants::{MAX_ALLOWED_RECIPIENTS, MAX_OATH_SECS};
use crate::errors::OathError;
use crate::events::OathExtended;
use crate::state::{Oath, OathStatus};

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

    /// Only needed to move the end: the agent's stake waits until then.
    pub agent: Option<Signer<'info>>,

    #[account(
        mut,
        has_one = user @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,
}

pub fn handler(ctx: Context<ExtendOath>, args: ExtendOathArgs) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    // The `user` of a sub-oath is the parent's agent, who must not be able to
    // raise limits that came from the parent.
    require!(!oath.is_sub_oath(), OathError::DelegatedOath);
    require!(oath.status == OathStatus::Active, OathError::OathNotActive);

    let now = Clock::get()?.unix_timestamp;
    require!(now < oath.expiry, OathError::OathExpired);
    let mut changed = false;

    if let Some(new_expiry) = args.new_expiry {
        let agent = ctx.accounts.agent.as_ref().map(|agent| agent.key());
        require!(agent == Some(oath.agent), OathError::UnauthorizedSigner);
        require!(new_expiry > oath.expiry, OathError::InvalidExtension);
        require!(new_expiry - now <= MAX_OATH_SECS, OathError::ExpiryTooFar);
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
