use anchor_lang::prelude::*;

use crate::constants::{AGENT_SEED, MAX_AGENT_NAME_LEN, MAX_METADATA_URI_LEN};
use crate::errors::OathError;
use crate::events::AgentRegistered;
use crate::state::AgentProfile;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RegisterAgentArgs {
    pub name: String,
    pub metadata_uri: String,
}

#[derive(Accounts)]
pub struct RegisterAgent<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    pub agent: Signer<'info>,

    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + AgentProfile::INIT_SPACE,
        seeds = [AGENT_SEED, agent.key().as_ref()],
        bump,
    )]
    pub agent_profile: Account<'info, AgentProfile>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<RegisterAgent>, args: RegisterAgentArgs) -> Result<()> {
    require!(
        args.name.len() <= MAX_AGENT_NAME_LEN,
        OathError::AgentNameTooLong
    );
    require!(
        args.metadata_uri.len() <= MAX_METADATA_URI_LEN,
        OathError::MetadataUriTooLong
    );

    let profile = &mut ctx.accounts.agent_profile;
    let is_new = profile.registered_at == 0;

    if !is_new {
        require_keys_eq!(
            profile.authority,
            ctx.accounts.authority.key(),
            OathError::UnauthorizedSigner
        );
    } else {
        profile.agent = ctx.accounts.agent.key();
        profile.authority = ctx.accounts.authority.key();
        profile.registered_at = Clock::get()?.unix_timestamp;
        profile.bump = ctx.bumps.agent_profile;
    }

    profile.name = args.name.clone();
    profile.metadata_uri = args.metadata_uri.clone();

    emit!(AgentRegistered {
        agent: profile.agent,
        authority: profile.authority,
        name: args.name,
        metadata_uri: args.metadata_uri,
    });

    Ok(())
}
