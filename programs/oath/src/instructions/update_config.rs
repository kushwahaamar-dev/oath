use anchor_lang::prelude::*;

use crate::constants::{CONFIG_SEED, MAX_KEEPER_FEE_LAMPORTS};
use crate::errors::OathError;
use crate::events::ConfigUpdated;
use crate::state::ProtocolConfig;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct UpdateConfigArgs {
    pub new_authority: Option<Pubkey>,
    pub oracle_pubkey: Option<Pubkey>,
    pub keeper_fee_lamports: Option<u64>,
    pub min_stake_lamports: Option<u64>,
    pub paused: Option<bool>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ OathError::UnauthorizedSigner,
    )]
    pub config: Account<'info, ProtocolConfig>,
}

pub fn handler(ctx: Context<UpdateConfig>, args: UpdateConfigArgs) -> Result<()> {
    let config = &mut ctx.accounts.config;

    if let Some(fee) = args.keeper_fee_lamports {
        require!(fee <= MAX_KEEPER_FEE_LAMPORTS, OathError::KeeperFeeTooHigh);
        config.keeper_fee_lamports = fee;
    }
    if let Some(new_authority) = args.new_authority {
        config.authority = new_authority;
    }
    if let Some(oracle) = args.oracle_pubkey {
        config.oracle_pubkey = oracle;
    }
    if let Some(min_stake) = args.min_stake_lamports {
        config.min_stake_lamports = min_stake;
    }
    if let Some(paused) = args.paused {
        config.paused = paused;
    }

    emit!(ConfigUpdated {
        authority: config.authority,
        oracle_pubkey: config.oracle_pubkey,
        keeper_fee_lamports: config.keeper_fee_lamports,
        min_stake_lamports: config.min_stake_lamports,
        paused: config.paused,
    });

    Ok(())
}
