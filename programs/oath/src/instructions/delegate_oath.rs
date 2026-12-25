use anchor_lang::prelude::*;
use anchor_lang::system_program;

use crate::chain::find_root;
use crate::constants::{AGENT_SEED, CONFIG_SEED, MAX_DELEGATION_DEPTH, OATH_SEED, VAULT_SEED};
use crate::errors::OathError;
use crate::events::{OathCreated, OathDelegated};
use crate::instructions::create_oath::CreateOathArgs;
use crate::merkle::check_domain_subset;
use crate::state::{bump, update_profile, ActionType, Oath, ProtocolConfig};

/// The parent oath's agent gives a sub-agent a narrower oath of its own.
///
/// Remaining accounts: every oath above the parent, from its own parent up.
#[derive(Accounts)]
#[instruction(args: CreateOathArgs)]
pub struct DelegateOath<'info> {
    /// The parent oath's agent, who is the `user` of the new oath.
    #[account(mut)]
    pub delegator: Signer<'info>,

    /// Puts up the new oath's stake.
    #[account(mut)]
    pub sub_agent: Signer<'info>,

    #[account(
        mut,
        constraint = parent_oath.agent == delegator.key() @ OathError::UnauthorizedSigner,
    )]
    pub parent_oath: Box<Account<'info, Oath>>,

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
    pub child_oath: Box<Account<'info, Oath>>,

    #[account(
        mut,
        seeds = [VAULT_SEED, child_oath.key().as_ref()],
        bump,
    )]
    pub child_stake_vault: SystemAccount<'info>,

    /// CHECK: the sub-agent's profile PDA; updated only if it was registered.
    #[account(mut, seeds = [AGENT_SEED, sub_agent.key().as_ref()], bump)]
    pub agent_profile: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

/// `domains_proof` shows that the child's website set is a subtree of the
/// parent's. It is empty when both commit to the same set.
pub fn handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, DelegateOath<'info>>,
    args: CreateOathArgs,
    domains_proof: Vec<[u8; 32]>,
) -> Result<()> {
    let parent = &mut ctx.accounts.parent_oath;
    let now = Clock::get()?.unix_timestamp;

    require!(!parent.is_terminal(), OathError::OathNotActive);
    require!(now < parent.expiry, OathError::OathExpired);
    find_root(parent, ctx.remaining_accounts, now)?;
    require!(
        parent.allowed_action_types.contains(&ActionType::Delegate),
        OathError::UnauthorizedActionType
    );
    require!(
        parent.depth < MAX_DELEGATION_DEPTH,
        OathError::DelegationDepthExceeded
    );

    let keeper_fee = ProtocolConfig::accept_stake(&ctx.accounts.config, args.stake_amount)?;
    args.validate(now)?;
    check_domain_subset(
        args.allowed_domains_hash,
        &domains_proof,
        parent.allowed_domains_hash,
    )?;
    require!(
        args.spend_cap <= parent.remaining_budget()
            && args.per_tx_cap <= parent.per_tx_cap
            && args.expiry <= parent.expiry
            && args
                .allowed_action_types
                .iter()
                .all(|t| parent.allowed_action_types.contains(t))
            && args
                .allowed_recipients
                .iter()
                .all(|r| parent.allowed_recipients.contains(r)),
        OathError::DelegationScopeExceeded
    );

    // The child's cap is carved out of the parent's budget so the parent
    // cannot also spend it or hand it to another sub-agent. What the child
    // does not use comes back through `settle_delegation`.
    parent.spent = parent
        .spent
        .checked_add(args.spend_cap)
        .ok_or(OathError::MathOverflow)?;

    let stake = args.stake_amount;
    system_program::transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer {
                from: ctx.accounts.sub_agent.to_account_info(),
                to: ctx.accounts.child_stake_vault.to_account_info(),
            },
        ),
        stake,
    )?;

    let child_key = ctx.accounts.child_oath.key();
    let child = Oath {
        parent: parent.key(),
        depth: parent.depth + 1,
        ..args.into_oath(
            ctx.accounts.delegator.key(),
            ctx.accounts.sub_agent.key(),
            ctx.accounts.child_stake_vault.key(),
            now,
            (ctx.bumps.child_oath, ctx.bumps.child_stake_vault),
            keeper_fee,
        )
    };

    emit!(OathCreated::new(child_key, &child));
    emit!(OathDelegated {
        parent_oath: child.parent,
        child_oath: child_key,
        delegator: child.user,
        sub_agent: child.agent,
        depth: child.depth,
        spend_cap: child.spend_cap,
        expiry: child.expiry,
    });
    ctx.accounts.child_oath.set_inner(child);

    update_profile(&ctx.accounts.agent_profile, |p| {
        bump(&mut p.oaths_created, 1)?;
        bump(&mut p.total_stake_lamports, stake)
    })
}
