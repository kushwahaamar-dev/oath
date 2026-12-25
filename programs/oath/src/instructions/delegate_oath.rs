use anchor_lang::prelude::*;
use anchor_lang::system_program;

use crate::constants::{
    CONFIG_SEED, DELEGATION_SEED, MAX_ALLOWED_ACTION_TYPES, MAX_ALLOWED_RECIPIENTS,
    MAX_DELEGATION_DEPTH, MAX_PURPOSE_URI_LEN, OATH_SEED, VAULT_SEED,
};
use crate::errors::OathError;
use crate::events::{OathCreated, OathDelegated};
use crate::instructions::create_oath::{has_duplicates, CreateOathArgs};
use crate::state::{load_if_initialized, DelegationLink, Oath, OathStatus, ProtocolConfig};

#[derive(Accounts)]
#[instruction(args: CreateOathArgs)]
pub struct DelegateOath<'info> {
    /// The parent oath's agent, acting as the authorizing delegator of the child oath.
    #[account(mut)]
    pub delegator: Signer<'info>,

    /// The sub-agent receiving the narrowed sub-oath and posting its own stake.
    #[account(mut)]
    pub sub_agent: Signer<'info>,

    #[account(
        mut,
        constraint = parent_oath.agent == delegator.key() @ OathError::UnauthorizedSigner,
    )]
    pub parent_oath: Account<'info, Oath>,

    /// CHECK: the parent's delegation link PDA, always passed so the depth
    /// limit cannot be skipped. It is uninitialized when the parent is a root
    /// oath; read with `load_if_initialized`.
    #[account(seeds = [DELEGATION_SEED, parent_oath.key().as_ref()], bump)]
    pub parent_delegation: UncheckedAccount<'info>,

    /// CHECK: the config PDA, read with `load_if_initialized`.
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: UncheckedAccount<'info>,

    #[account(
        init,
        payer = delegator,
        space = 8 + Oath::INIT_SPACE,
        seeds = [
            OATH_SEED,
            delegator.key().as_ref(),
            sub_agent.key().as_ref(),
            &args.oath_id.to_le_bytes(),
        ],
        bump,
    )]
    pub child_oath: Account<'info, Oath>,

    #[account(
        mut,
        seeds = [VAULT_SEED, child_oath.key().as_ref()],
        bump,
    )]
    pub child_stake_vault: SystemAccount<'info>,

    #[account(
        init,
        payer = delegator,
        space = 8 + DelegationLink::INIT_SPACE,
        seeds = [DELEGATION_SEED, child_oath.key().as_ref()],
        bump,
    )]
    pub delegation_link: Account<'info, DelegationLink>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<DelegateOath>, args: CreateOathArgs) -> Result<()> {
    let parent = &mut ctx.accounts.parent_oath;
    let now = Clock::get()?.unix_timestamp;

    require!(parent.status == OathStatus::Active, OathError::OathNotActive);
    require!(now < parent.expiry, OathError::OathExpired);

    if let Some(config) = load_if_initialized::<ProtocolConfig>(&ctx.accounts.config)? {
        config.check_new_stake(args.stake_amount)?;
    }

    let depth = match load_if_initialized::<DelegationLink>(&ctx.accounts.parent_delegation)? {
        Some(link) => link
            .depth
            .checked_add(1)
            .ok_or(OathError::MathOverflow)?,
        None => 1,
    };
    require!(depth <= MAX_DELEGATION_DEPTH, OathError::DelegationDepthExceeded);

    require!(args.stake_amount > 0, OathError::ZeroStake);
    require!(args.spend_cap > 0, OathError::InvalidCaps);
    require!(
        args.per_tx_cap > 0 && args.per_tx_cap <= args.spend_cap,
        OathError::InvalidCaps
    );
    require!(
        args.purpose_uri.len() <= MAX_PURPOSE_URI_LEN,
        OathError::PurposeUriTooLong
    );
    require!(
        !args.allowed_action_types.is_empty(),
        OathError::EmptyAllowlist
    );
    require!(
        args.allowed_action_types.len() <= MAX_ALLOWED_ACTION_TYPES,
        OathError::TooManyActionTypes
    );
    require!(
        !args.allowed_recipients.is_empty(),
        OathError::EmptyAllowlist
    );
    require!(
        args.allowed_recipients.len() <= MAX_ALLOWED_RECIPIENTS,
        OathError::TooManyRecipients
    );
    require!(
        !has_duplicates(&args.allowed_action_types),
        OathError::DuplicateAllowlistEntry
    );
    require!(
        !has_duplicates(&args.allowed_recipients),
        OathError::DuplicateAllowlistEntry
    );
    require!(args.expiry > now, OathError::ExpiryInPast);

    if parent.allowed_domains_hash != [0u8; 32] {
        require!(
            args.allowed_domains_hash != [0u8; 32],
            OathError::DelegationScopeExceeded
        );
    }
    require!(
        args.spend_cap <= parent.remaining_budget(),
        OathError::DelegationScopeExceeded
    );
    require!(
        args.per_tx_cap <= parent.per_tx_cap,
        OathError::DelegationScopeExceeded
    );
    require!(
        args.expiry <= parent.expiry,
        OathError::DelegationScopeExceeded
    );
    for action_type in &args.allowed_action_types {
        require!(
            parent.allowed_action_types.contains(action_type),
            OathError::DelegationScopeExceeded
        );
    }
    for recipient in &args.allowed_recipients {
        require!(
            parent.allowed_recipients.contains(recipient),
            OathError::DelegationScopeExceeded
        );
    }

    // The child's cap is carved out of the parent's budget so the parent
    // cannot also spend it or hand it to another sub-agent.
    parent.spent = parent
        .spent
        .checked_add(args.spend_cap)
        .ok_or(OathError::MathOverflow)?;

    let cpi_ctx = CpiContext::new(
        ctx.accounts.system_program.to_account_info(),
        system_program::Transfer {
            from: ctx.accounts.sub_agent.to_account_info(),
            to: ctx.accounts.child_stake_vault.to_account_info(),
        },
    );
    system_program::transfer(cpi_ctx, args.stake_amount)?;

    let child = &mut ctx.accounts.child_oath;
    child.user = ctx.accounts.delegator.key();
    child.agent = ctx.accounts.sub_agent.key();
    child.oath_id = args.oath_id;
    child.purpose_hash = args.purpose_hash;
    child.purpose_uri = args.purpose_uri;
    child.spend_cap = args.spend_cap;
    child.spent = 0;
    child.per_tx_cap = args.per_tx_cap;
    child.stake_amount = args.stake_amount;
    child.stake_vault = ctx.accounts.child_stake_vault.key();
    child.allowed_action_types = args.allowed_action_types;
    child.allowed_recipients = args.allowed_recipients;
    child.allowed_domains_hash = args.allowed_domains_hash;
    child.expiry = args.expiry;
    child.created_at = now;
    child.status = OathStatus::Active;
    child.action_count = 0;
    child.bump = ctx.bumps.child_oath;
    child.vault_bump = ctx.bumps.child_stake_vault;

    let link = &mut ctx.accounts.delegation_link;
    link.parent_oath = parent.key();
    link.child_oath = child.key();
    link.delegator = ctx.accounts.delegator.key();
    link.sub_agent = ctx.accounts.sub_agent.key();
    link.depth = depth;
    link.created_at = now;
    link.bump = ctx.bumps.delegation_link;

    emit!(OathCreated {
        oath: child.key(),
        user: child.user,
        agent: child.agent,
        oath_id: child.oath_id,
        spend_cap: child.spend_cap,
        per_tx_cap: child.per_tx_cap,
        stake_amount: child.stake_amount,
        expiry: child.expiry,
        purpose_hash: child.purpose_hash,
    });

    emit!(OathDelegated {
        parent_oath: parent.key(),
        child_oath: child.key(),
        delegator: link.delegator,
        sub_agent: link.sub_agent,
        depth,
        spend_cap: child.spend_cap,
        expiry: child.expiry,
    });

    Ok(())
}
