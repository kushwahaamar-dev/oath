use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::chain::find_root;
use crate::constants::OATH_SEED;
use crate::errors::OathError;
use crate::events::PaymentMade;
use crate::merkle::check_domain;
use crate::state::{ActionType, Oath};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PayArgs {
    pub amount: u64,
    /// The website being paid. The agent states this and the chain cannot see
    /// whether it is true, so the recipient list is what protects the money.
    pub domain: String,
    pub merkle_proof: Vec<[u8; 32]>,
}

/// Pay from the user's purse, within the oath.
///
/// The purse is an ordinary token account that the user owns. The user has
/// approved the root oath's address as its delegate, for a set amount. The
/// agent is neither owner nor delegate, so this instruction is its only way to
/// spend, and the token program itself refuses anything over the approval.
///
/// The agent only signs. Its wallet can be empty, because whoever submits the
/// transaction pays the fee.
///
/// Remaining accounts, for a sub-oath only: (delegation link, parent oath)
/// pairs from this oath up to its root.
#[derive(Accounts)]
pub struct Pay<'info> {
    pub agent: Signer<'info>,

    #[account(mut, has_one = agent @ OathError::UnauthorizedSigner)]
    pub oath: Box<Account<'info, Oath>>,

    #[account(mut, token::mint = mint)]
    pub purse: Box<Account<'info, TokenAccount>>,

    pub mint: Box<Account<'info, Mint>>,

    /// The account being paid. Its owner must be on the oath's recipient list.
    #[account(mut, token::mint = mint)]
    pub recipient_token: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handler<'info>(ctx: Context<'_, '_, 'info, 'info, Pay<'info>>, args: PayArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let recipient = ctx.accounts.recipient_token.owner;
    let oath = &mut ctx.accounts.oath;

    oath.spent = oath.validate_action_scope(now, ActionType::Payment, recipient, args.amount)?;
    let domain_hash = check_domain(oath.allowed_domains_hash, &args.domain, &args.merkle_proof)?;
    oath.action_count = oath
        .action_count
        .checked_add(1)
        .ok_or(OathError::MathOverflow)?;

    let parent = find_root(oath.key(), ctx.remaining_accounts, now)?;
    let root = parent.as_ref().unwrap_or(oath);
    let purse = &ctx.accounts.purse;
    require_keys_eq!(purse.owner, root.user, OathError::WrongPurseOwner);
    require!(
        purse.delegate.contains(&root.key()),
        OathError::PurseNotApproved
    );
    token::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: purse.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.recipient_token.to_account_info(),
                authority: root.to_account_info(),
            },
            &[&[
                OATH_SEED,
                root.user.as_ref(),
                root.agent.as_ref(),
                &root.oath_id.to_le_bytes(),
                &[root.bump],
            ]],
        ),
        args.amount,
        ctx.accounts.mint.decimals,
    )?;

    emit!(PaymentMade {
        oath: oath.key(),
        root_oath: root.key(),
        seq: oath.action_count,
        recipient,
        mint: ctx.accounts.mint.key(),
        amount: args.amount,
        spent_after: oath.spent,
        domain_hash,
    });

    Ok(())
}
