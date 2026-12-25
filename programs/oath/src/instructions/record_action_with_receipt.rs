use anchor_lang::prelude::*;

use crate::chain::act;
use crate::constants::RECEIPT_SEED;
use crate::errors::OathError;
use crate::events::ActionReceiptCreated;
use crate::state::{Action, ActionReceipt, ActionType, Oath};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordActionWithReceiptArgs {
    pub expected_seq: u32,
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub domain: String,
    pub merkle_proof: Vec<[u8; 32]>,
}

/// `record_action`, with the result in an account other programs can read.
/// Takes the same remaining accounts.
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

pub fn handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, RecordActionWithReceipt<'info>>,
    args: RecordActionWithReceiptArgs,
) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    let now = Clock::get()?.unix_timestamp;
    let (_, domain_hash) = act(
        oath,
        ctx.remaining_accounts,
        now,
        &Action {
            kind: args.action_type,
            recipient: args.recipient,
            amount: args.amount,
            domain: &args.domain,
            domain_proof: &args.merkle_proof,
        },
    )?;
    require!(
        args.expected_seq == oath.action_count,
        OathError::InvalidReceiptSequence
    );

    let receipt = ActionReceipt {
        oath: oath.key(),
        seq: oath.action_count,
        action_type: args.action_type,
        recipient: args.recipient,
        amount: args.amount,
        domain_hash,
        recorded_at: now,
        bump: ctx.bumps.receipt,
    };
    emit!(ActionReceiptCreated {
        receipt: ctx.accounts.receipt.key(),
        oath: receipt.oath,
        seq: receipt.seq,
        action_type: receipt.action_type,
        recipient: receipt.recipient,
        amount: receipt.amount,
        domain_hash,
    });
    ctx.accounts.receipt.set_inner(receipt);

    Ok(())
}
