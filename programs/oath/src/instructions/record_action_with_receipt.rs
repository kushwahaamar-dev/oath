use anchor_lang::prelude::*;

use crate::constants::{MAX_DOMAIN_LEN, MAX_MERKLE_PROOF_LEN, RECEIPT_SEED};
use crate::errors::OathError;
use crate::events::ActionReceiptCreated;
use crate::merkle::{domain_leaf, verify_merkle_proof};
use crate::state::{ActionReceipt, ActionType, Oath, OathStatus};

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

    require!(oath.status == OathStatus::Active, OathError::OathNotActive);
    require!(now < oath.expiry, OathError::OathExpired);

    let next_seq = oath
        .action_count
        .checked_add(1)
        .ok_or(OathError::MathOverflow)?;
    require!(args.expected_seq == next_seq, OathError::InvalidReceiptSequence);

    let moves_value = matches!(
        args.action_type,
        ActionType::Payment | ActionType::TokenTransfer
    );
    if moves_value {
        require!(args.amount > 0, OathError::ZeroAmount);
    }

    require!(
        args.domain.len() <= MAX_DOMAIN_LEN,
        OathError::DomainTooLong
    );
    require!(
        args.merkle_proof.len() <= MAX_MERKLE_PROOF_LEN,
        OathError::MerkleProofTooDeep
    );

    require!(
        oath.allowed_action_types.contains(&args.action_type),
        OathError::UnauthorizedActionType
    );
    require!(
        oath.allowed_recipients.contains(&args.recipient),
        OathError::RecipientNotAllowed
    );

    let leaf = if args.domain.is_empty() {
        [0u8; 32]
    } else {
        domain_leaf(&args.domain)
    };
    if oath.allowed_domains_hash != [0u8; 32] {
        require!(!args.domain.is_empty(), OathError::InvalidDomainProof);
        require!(
            verify_merkle_proof(leaf, &args.merkle_proof, oath.allowed_domains_hash),
            OathError::InvalidDomainProof
        );
    }

    require!(args.amount <= oath.per_tx_cap, OathError::PerTxCapExceeded);
    let new_spent = oath
        .spent
        .checked_add(args.amount)
        .ok_or(OathError::MathOverflow)?;
    require!(new_spent <= oath.spend_cap, OathError::SpendCapExceeded);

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
