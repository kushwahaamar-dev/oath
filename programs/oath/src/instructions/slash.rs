use anchor_lang::prelude::*;
use anchor_lang::solana_program::ed25519_program;
use anchor_lang::solana_program::sysvar::instructions::{
    load_instruction_at_checked, ID as INSTRUCTIONS_SYSVAR_ID,
};

use crate::constants::{AGENT_SEED, CLAIM_WINDOW_SECS, CONFIG_SEED, SLASH_DOMAIN, VAULT_SEED};
use crate::errors::OathError;
use crate::events::OathSlashed;
use crate::state::{bump, update_profile, Oath, OathStatus, ProtocolConfig};
use crate::vault;

/// The judge (the config's oracle key) rules off chain and signs exactly what
/// it awards. The caller puts an Ed25519 precompile instruction with that
/// signature at index 0 of the transaction, and this handler reads it through
/// the instructions sysvar.
///
/// The program cannot see an off-chain violation. It enforces the ruling and
/// its limits; whether the ruling is fair depends on the judge.
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct SlashArgs {
    /// Lamports of stake awarded to the user. The rest returns to the agent.
    pub amount: u64,
    /// SHA-256 of the evidence the judge ruled on, so anyone can check it later.
    pub evidence_hash: [u8; 32],
}

/// The exact bytes the judge signs, numbers in little endian. An oath on another
/// cluster can have the same address, so the message names this deployment too.
fn slash_message(config: &ProtocolConfig, oath: Pubkey, args: &SlashArgs) -> Vec<u8> {
    [
        SLASH_DOMAIN,
        &config.initialized_at.to_le_bytes(),
        oath.as_ref(),
        &args.amount.to_le_bytes(),
        &args.evidence_hash,
    ]
    .concat()
}

#[derive(Accounts)]
pub struct Slash<'info> {
    #[account(mut)]
    pub slasher: Signer<'info>,

    #[account(
        mut,
        has_one = user @ OathError::UnauthorizedSigner,
        has_one = agent @ OathError::UnauthorizedSigner,
    )]
    pub oath: Account<'info, Oath>,

    /// CHECK: receives the award; pinned via `has_one = user`.
    #[account(mut)]
    pub user: UncheckedAccount<'info>,

    /// CHECK: receives what was not awarded; pinned via `has_one = agent`.
    #[account(mut)]
    pub agent: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, oath.key().as_ref()],
        bump = oath.vault_bump,
    )]
    pub stake_vault: SystemAccount<'info>,

    /// CHECK: the instructions sysvar. Address constraint ensures the
    /// caller cannot substitute a crafted account.
    #[account(address = INSTRUCTIONS_SYSVAR_ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,

    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, ProtocolConfig>,

    /// CHECK: the agent's profile PDA, always passed so the outcome cannot be
    /// left off its record; updated only if it was registered.
    #[account(mut, seeds = [AGENT_SEED, oath.agent.as_ref()], bump)]
    pub agent_profile: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Slash>, args: SlashArgs) -> Result<()> {
    let oath = &mut ctx.accounts.oath;
    require!(oath.status == OathStatus::Active, OathError::OathNotActive);
    require!(
        Clock::get()?.unix_timestamp < oath.expiry.saturating_add(CLAIM_WINDOW_SECS),
        OathError::ClaimWindowClosed
    );

    let staked = ctx.accounts.stake_vault.lamports();
    require!(
        args.amount > 0 && args.amount <= staked,
        OathError::InvalidSlashAmount
    );

    let config = &ctx.accounts.config;
    verify_oracle_attestation(
        &ctx.accounts.instructions_sysvar,
        &slash_message(config, oath.key(), &args),
        &config.oracle_pubkey,
    )?;

    // If the agent's address cannot take the rest, it goes to the user too, so
    // an agent cannot make a ruling fail. For an empty wallet that is any rest
    // under 890,880 lamports, which the vault could not keep either.
    let rest = staked - args.amount;
    let returned = if vault::can_receive(&ctx.accounts.agent, rest)? {
        rest
    } else {
        0
    };
    let awarded = staked - returned;
    for (to, amount) in [
        (ctx.accounts.user.as_ref(), awarded),
        (ctx.accounts.agent.as_ref(), returned),
    ] {
        vault::pay_out(
            &ctx.accounts.stake_vault,
            to,
            &ctx.accounts.system_program,
            amount,
            oath,
        )?;
    }
    oath.status = OathStatus::Slashed;
    update_profile(&ctx.accounts.agent_profile, |p| {
        bump(&mut p.oaths_slashed, 1)?;
        bump(&mut p.total_slashed_lamports, awarded)
    })?;

    emit!(OathSlashed {
        oath: oath.key(),
        slasher: ctx.accounts.slasher.key(),
        awarded_to_user: awarded,
        returned_to_agent: returned,
        evidence_hash: args.evidence_hash,
    });

    Ok(())
}

/// Verify that instruction 0 in this transaction is an Ed25519
/// precompile verifying the oracle's signature over `expected_msg`.
///
/// The Ed25519 precompile instruction data layout (single signature,
/// everything inline):
/// ```text
/// byte 0:       num_signatures     (= 1)
/// byte 1:       padding
/// bytes 2..16:  Ed25519SignatureOffsets struct
///   - signature_offset:              u16 little-endian
///   - signature_instruction_index:   u16 (0xFFFF = this ix)
///   - public_key_offset:             u16
///   - public_key_instruction_index:  u16
///   - message_data_offset:           u16
///   - message_data_size:             u16
///   - message_instruction_index:     u16
/// remainder:    signature | pubkey | message bytes at the listed
///               offsets (layout is not fixed; we follow offsets).
/// ```
fn verify_oracle_attestation(
    instructions_sysvar: &UncheckedAccount,
    expected_msg: &[u8],
    trusted_oracle: &Pubkey,
) -> Result<()> {
    let ix = load_instruction_at_checked(0, &instructions_sysvar.to_account_info())
        .map_err(|_| error!(OathError::InvalidSlashProof))?;

    require_keys_eq!(
        ix.program_id,
        ed25519_program::ID,
        OathError::InvalidSlashProof
    );

    let data = &ix.data;
    require!(data.len() >= 16, OathError::InvalidSlashProof);
    require!(data[0] == 1, OathError::InvalidSlashProof);

    // Parse the 14-byte SignatureOffsets struct starting at byte 2.
    let read_u16 = |off: usize| u16::from_le_bytes([data[off], data[off + 1]]) as usize;
    let sig_offset = read_u16(2);
    let sig_ix_index = read_u16(4);
    let pk_offset = read_u16(6);
    let pk_ix_index = read_u16(8);
    let msg_offset = read_u16(10);
    let msg_size = read_u16(12);
    let msg_ix_index = read_u16(14);

    // All three components must be inline in this precompile's data.
    // 0xFFFF (u16::MAX) signals "this instruction's data".
    require!(
        sig_ix_index == u16::MAX as usize
            && pk_ix_index == u16::MAX as usize
            && msg_ix_index == u16::MAX as usize,
        OathError::InvalidSlashProof
    );

    require!(
        pk_offset + 32 <= data.len()
            && sig_offset + 64 <= data.len()
            && msg_offset + msg_size <= data.len(),
        OathError::InvalidSlashProof
    );

    let signer_pk = &data[pk_offset..pk_offset + 32];
    require!(
        signer_pk == trusted_oracle.to_bytes(),
        OathError::InvalidSlashProof
    );

    require!(msg_size == expected_msg.len(), OathError::InvalidSlashProof);
    let msg = &data[msg_offset..msg_offset + msg_size];
    require!(msg == expected_msg, OathError::InvalidSlashProof);

    Ok(())
}
