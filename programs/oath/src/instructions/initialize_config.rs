use anchor_lang::prelude::*;

use crate::constants::{CONFIG_SEED, MAX_KEEPER_FEE_LAMPORTS};
use crate::errors::OathError;
use crate::events::ConfigUpdated;
use crate::state::ProtocolConfig;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InitializeConfigArgs {
    pub oracle_pubkey: Pubkey,
    pub keeper_fee_lamports: u64,
    pub min_stake_lamports: u64,
}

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

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<InitializeConfig>, args: InitializeConfigArgs) -> Result<()> {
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

    emit!(ConfigUpdated {
        authority: config.authority,
        oracle_pubkey: config.oracle_pubkey,
        keeper_fee_lamports: config.keeper_fee_lamports,
        min_stake_lamports: config.min_stake_lamports,
        paused: config.paused,
    });

    Ok(())
}
