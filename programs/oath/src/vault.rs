use anchor_lang::prelude::*;
use anchor_lang::system_program;

use crate::constants::VAULT_SEED;
use crate::state::Oath;

/// Send lamports out of an oath's stake vault, signed by the vault's PDA.
pub fn pay_out<'info>(
    vault: &SystemAccount<'info>,
    to: &AccountInfo<'info>,
    system_program: &Program<'info, System>,
    amount: u64,
    oath: &Account<'info, Oath>,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    system_program::transfer(
        CpiContext::new_with_signer(
            system_program.to_account_info(),
            system_program::Transfer {
                from: vault.to_account_info(),
                to: to.clone(),
            },
            &[&[VAULT_SEED, oath.key().as_ref(), &[oath.vault_bump]]],
        ),
        amount,
    )
}

/// Send an ended oath's stake back to its agent and report how much moved.
///
/// If the agent's address cannot take it, the stake stays in the vault and
/// goes to the user when they close the oath. Failing instead would let an
/// agent block its own revocation.
pub fn return_stake<'info>(
    vault: &SystemAccount<'info>,
    agent: &AccountInfo<'info>,
    system_program: &Program<'info, System>,
    oath: &Account<'info, Oath>,
) -> Result<u64> {
    let stake = vault.lamports();
    if !can_receive(agent, stake)? {
        return Ok(0);
    }
    pay_out(vault, agent, system_program, stake, oath)?;
    Ok(stake)
}

/// The runtime fails any transaction that sends lamports to a program, or
/// that leaves an account with less than its rent.
pub fn can_receive(to: &AccountInfo, amount: u64) -> Result<bool> {
    let least = Rent::get()?.minimum_balance(to.data_len());
    Ok(!to.executable && to.lamports().saturating_add(amount) >= least)
}
