use anchor_lang::prelude::*;
use anchor_lang::system_program;

use crate::constants::{
    AGENT_SEED, CONFIG_SEED, MAX_ALLOWED_ACTION_TYPES, MAX_ALLOWED_RECIPIENTS, MAX_OATH_SECS,
    MAX_PURPOSE_URI_LEN, OATH_SEED, VAULT_SEED,
};
use crate::errors::OathError;
use crate::events::OathCreated;
use crate::state::{bump, update_profile, ActionType, Oath, OathStatus, ProtocolConfig};

/// Arguments for `create_oath`, packaged into a struct so instruction
/// introspection (and the generated IDL) stays clean.
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateOathArgs {
    pub oath_id: u64,
    pub purpose_hash: [u8; 32],
    pub purpose_uri: String,
    pub spend_cap: u64,
    pub per_tx_cap: u64,
    pub stake_amount: u64,
    pub allowed_action_types: Vec<ActionType>,
    pub allowed_recipients: Vec<Pubkey>,
    /// Merkle root of the allowed websites, or zero for no website limit.
    pub allowed_domains_hash: [u8; 32],
    pub expiry: i64,
}

impl CreateOathArgs {
    pub fn validate(&self, now: i64) -> Result<()> {
        require!(self.stake_amount > 0, OathError::ZeroStake);
        require!(
            self.per_tx_cap > 0 && self.per_tx_cap <= self.spend_cap,
            OathError::InvalidCaps
        );
        require!(
            self.purpose_uri.len() <= MAX_PURPOSE_URI_LEN,
            OathError::PurposeUriTooLong
        );
        require!(
            !self.allowed_action_types.is_empty() && !self.allowed_recipients.is_empty(),
            OathError::EmptyAllowlist
        );
        require!(
            self.allowed_action_types.len() <= MAX_ALLOWED_ACTION_TYPES,
            OathError::TooManyActionTypes
        );
        require!(
            self.allowed_recipients.len() <= MAX_ALLOWED_RECIPIENTS,
            OathError::TooManyRecipients
        );
        require!(
            !has_duplicates(&self.allowed_action_types)
                && !has_duplicates(&self.allowed_recipients),
            OathError::DuplicateAllowlistEntry
        );
        require!(
            Oath::id_is_current(self.oath_id, now),
            OathError::IdNotCurrent
        );
        require!(self.expiry > now, OathError::ExpiryInPast);
        require!(self.expiry - now <= MAX_OATH_SECS, OathError::ExpiryTooFar);
        Ok(())
    }

    pub fn into_oath(
        self,
        user: Pubkey,
        agent: Pubkey,
        stake_vault: Pubkey,
        now: i64,
        (bump, vault_bump): (u8, u8),
        keeper_fee: u64,
    ) -> Oath {
        Oath {
            user,
            agent,
            oath_id: self.oath_id,
            purpose_hash: self.purpose_hash,
            purpose_uri: self.purpose_uri,
            spend_cap: self.spend_cap,
            spent: 0,
            per_tx_cap: self.per_tx_cap,
            stake_amount: self.stake_amount,
            stake_vault,
            allowed_action_types: self.allowed_action_types,
            allowed_recipients: self.allowed_recipients,
            allowed_domains_hash: self.allowed_domains_hash,
            expiry: self.expiry,
            created_at: now,
            status: OathStatus::Active,
            action_count: 0,
            bump,
            vault_bump,
            keeper_fee,
            parent: Pubkey::default(),
            depth: 0,
            returned: 0,
        }
    }
}

#[derive(Accounts)]
#[instruction(args: CreateOathArgs)]
pub struct CreateOath<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(mut, constraint = agent.key() != user.key() @ OathError::AgentIsUser)]
    pub agent: Signer<'info>,

    #[account(
        init,
        payer = user,
        space = 8 + Oath::INIT_SPACE,
        seeds = [
            OATH_SEED,
            user.key().as_ref(),
            agent.key().as_ref(),
            &args.oath_id.to_le_bytes(),
        ],
        bump,
    )]
    pub oath: Box<Account<'info, Oath>>,

    #[account(
        mut,
        seeds = [VAULT_SEED, oath.key().as_ref()],
        bump,
    )]
    pub stake_vault: SystemAccount<'info>,

    /// CHECK: the config PDA, always passed so pause and minimum stake cannot
    /// be skipped; read with `load_if_initialized`.
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: UncheckedAccount<'info>,

    /// CHECK: the agent's profile PDA; updated only if it was registered.
    #[account(mut, seeds = [AGENT_SEED, agent.key().as_ref()], bump)]
    pub agent_profile: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<CreateOath>, args: CreateOathArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let keeper_fee = ProtocolConfig::accept_stake(&ctx.accounts.config, args.stake_amount)?;
    args.validate(now)?;

    let stake = args.stake_amount;
    system_program::transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer {
                from: ctx.accounts.agent.to_account_info(),
                to: ctx.accounts.stake_vault.to_account_info(),
            },
        ),
        stake,
    )?;

    let oath = args.into_oath(
        ctx.accounts.user.key(),
        ctx.accounts.agent.key(),
        ctx.accounts.stake_vault.key(),
        now,
        (ctx.bumps.oath, ctx.bumps.stake_vault),
        keeper_fee,
    );
    emit!(OathCreated::new(ctx.accounts.oath.key(), &oath));
    ctx.accounts.oath.set_inner(oath);

    update_profile(&ctx.accounts.agent_profile, |p| {
        bump(&mut p.oaths_created, 1)?;
        bump(&mut p.total_stake_lamports, stake)
    })
}

fn has_duplicates<T: PartialEq>(items: &[T]) -> bool {
    items
        .iter()
        .enumerate()
        .any(|(i, item)| items[i + 1..].contains(item))
}
