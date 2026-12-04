use anchor_lang::prelude::*;

use crate::constants::{MAX_DOMAIN_LEN, MAX_MERKLE_PROOF_LEN};
use crate::errors::OathError;
use crate::events::DomainActionRecorded;
use crate::merkle::{domain_leaf, verify_merkle_proof};
use crate::state::{ActionType, Oath, OathStatus};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordActionWithDomainArgs {
    pub action_type: ActionType,
    pub recipient: Pubkey,
    pub amount: u64,
    pub domain: String,
    pub merkle_proof: Vec<[u8; 32]>,
}

#[derive(Accounts)]
pub struct RecordActionWithDomain<'info> {
    pub agent: Signer<'info>,

    #[account(
        mut,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,
}

pub fn handler(
    ctx: Context<RecordActionWithDomain>,
    args: RecordActionWithDomainArgs,
) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    let now = Clock::get()?.unix_timestamp;

    require!(oath.status == OathStatus::Active, OathError::OathNotActive);
    require!(now < oath.expiry, OathError::OathExpired);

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

    let leaf = domain_leaf(&args.domain);
    if oath.allowed_domains_hash != [0u8; 32] {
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
    oath.action_count = oath
        .action_count
        .checked_add(1)
        .ok_or(OathError::MathOverflow)?;

    emit!(DomainActionRecorded {
        oath: oath.key(),
        seq: oath.action_count,
        action_type: args.action_type,
        recipient: args.recipient,
        amount: args.amount,
        spent_after: oath.spent,
        domain_hash: leaf,
    });

    Ok(())
}
