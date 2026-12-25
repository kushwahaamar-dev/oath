use anchor_lang::prelude::*;

use crate::constants::RECEIPT_SEED;
use crate::errors::OathError;
use crate::events::ActionReceiptCreated;
use crate::merkle::check_domain;
use crate::state::{ActionReceipt, ActionType, Oath};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordActionWithReceiptArgs {
    pub expected_seq: u32,
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub domain: String,
    pub merkle_proof: Vec<[u8; 32]>,
}

#[derive(Accounts)]
#[instruction(args: RecordActionWithReceiptArgs)]
pub struct RecordActionWithReceipt<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,

    #[account(
        mut,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,

    #[account(
        init,
        payer = agent,
        space = 8 + ActionReceipt::INIT_SPACE,
        seeds = [
            RECEIPT_SEED,
            oath.key().as_ref(),
            &args.expected_seq.to_le_bytes(),
        ],
        bump,
    )]
    pub receipt: Account<'info, ActionReceipt>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<RecordActionWithReceipt>,
    args: RecordActionWithReceiptArgs,
) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    let now = Clock::get()?.unix_timestamp;

    let new_spent =
        oath.validate_action_scope(now, args.action_type, args.recipient, args.amount)?;

    let next_seq = oath
        .action_count
        .checked_add(1)
        .ok_or(OathError::MathOverflow)?;
    require!(
        args.expected_seq == next_seq,
        OathError::InvalidReceiptSequence
    );

    let leaf = check_domain(oath.allowed_domains_hash, &args.domain, &args.merkle_proof)?;

    oath.spent = new_spent;
    oath.action_count = next_seq;

    let receipt = &mut ctx.accounts.receipt;
    receipt.oath = oath.key();
    receipt.seq = next_seq;
    receipt.action_type = args.action_type;
    receipt.recipient = args.recipient;
    receipt.amount = args.amount;
    receipt.domain_hash = leaf;
    receipt.recorded_at = now;
    receipt.bump = ctx.bumps.receipt;

    emit!(ActionReceiptCreated {
        receipt: receipt.key(),
        oath: oath.key(),
        seq: next_seq,
        action_type: args.action_type,
        recipient: args.recipient,
        amount: args.amount,
        domain_hash: leaf,
    });

    Ok(())
}
