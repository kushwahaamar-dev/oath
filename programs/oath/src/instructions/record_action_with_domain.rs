use anchor_lang::prelude::*;

use crate::constants::{MAX_DOMAIN_LEN, MAX_MERKLE_PROOF_LEN};
use crate::errors::OathError;
use crate::events::DomainActionRecorded;
use crate::merkle::{domain_leaf, verify_merkle_proof};
use crate::state::{ActionType, Oath};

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

    let new_spent = oath.validate_action_scope(now, args.action_type, args.recipient, args.amount)?;

    require!(
        args.domain.len() <= MAX_DOMAIN_LEN,
        OathError::DomainTooLong
    );
    require!(
        args.merkle_proof.len() <= MAX_MERKLE_PROOF_LEN,
        OathError::MerkleProofTooDeep
    );

    let leaf = domain_leaf(&args.domain);
    if oath.allowed_domains_hash != [0u8; 32] {
        require!(!args.domain.is_empty(), OathError::InvalidDomainProof);
        require!(
            verify_merkle_proof(leaf, &args.merkle_proof, oath.allowed_domains_hash),
            OathError::InvalidDomainProof
        );
    }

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
