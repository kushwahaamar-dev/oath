use anchor_lang::prelude::*;

use crate::constants::{CONFIG_SEED, MAX_KEEPER_FEE_LAMPORTS, UPGRADEABLE_LOADER_ID};
use crate::errors::OathError;
use crate::events::ConfigUpdated;
use crate::state::ProtocolConfig;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InitializeConfigArgs {
    pub oracle_pubkey: Pubkey,
    pub keeper_fee_lamports: u64,
    pub min_stake_lamports: u64,
}

/// Only the program's upgrade authority can do this. Otherwise the first
/// stranger to call it after a deploy would name the judge.
#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + ProtocolConfig::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump,
    )]
    pub config: Account<'info, ProtocolConfig>,

    /// CHECK: where the loader records this program's upgrade authority. The
    /// address is derived from the program id, so it cannot be swapped.
    #[account(
        seeds = [crate::ID.as_ref()],
        seeds::program = UPGRADEABLE_LOADER_ID,
        bump,
    )]
    pub program_data: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<InitializeConfig>, args: InitializeConfigArgs) -> Result<()> {
    require!(
        is_upgrade_authority(
            &ctx.accounts.program_data.try_borrow_data()?,
            ctx.accounts.authority.key,
        ),
        OathError::NotUpgradeAuthority
    );
    require!(
        args.keeper_fee_lamports <= MAX_KEEPER_FEE_LAMPORTS,
        OathError::KeeperFeeTooHigh
    );

    let config = &mut ctx.accounts.config;
    config.authority = ctx.accounts.authority.key();
    config.oracle_pubkey = args.oracle_pubkey;
    config.keeper_fee_lamports = args.keeper_fee_lamports;
    config.min_stake_lamports = args.min_stake_lamports;
    config.paused = false;
    config.bump = ctx.bumps.config;
    config.initialized_at = Clock::get()?.unix_timestamp;

    emit!(ConfigUpdated {
        authority: config.authority,
        oracle_pubkey: config.oracle_pubkey,
        keeper_fee_lamports: config.keeper_fee_lamports,
        min_stake_lamports: config.min_stake_lamports,
        paused: config.paused,
    });

    Ok(())
}

/// The loader's header is a u32 tag (3 means program data), a u64 slot, then
/// the authority as a one-byte option and a key. Reading it by hand keeps
/// bincode, about 40 KB, out of the program.
fn is_upgrade_authority(program_data: &[u8], key: &Pubkey) -> bool {
    program_data.len() >= 45
        && program_data[..4] == 3u32.to_le_bytes()
        && program_data[12] == 1
        && program_data[13..45] == key.to_bytes()
}
