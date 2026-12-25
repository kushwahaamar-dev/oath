use anchor_lang::prelude::*;

use crate::errors::OathError;
use crate::merkle::check_domain;
use crate::state::{Action, Oath};

/// The one way anything is done under an oath: checks it against the oath, its
/// websites and every oath above it, then counts it. Returns the root oath if
/// this is a sub-oath, and the hash of the website.
pub fn act<'info>(
    oath: &mut Account<'info, Oath>,
    above: &'info [AccountInfo<'info>],
    now: i64,
    action: &Action,
) -> Result<(Option<Account<'info, Oath>>, [u8; 32])> {
    oath.spent = oath.check(now, action)?;
    let domain_hash = check_domain(
        oath.allowed_domains_hash,
        action.domain,
        action.domain_proof,
    )?;
    oath.action_count = oath
        .action_count
        .checked_add(1)
        .ok_or(OathError::MathOverflow)?;
    Ok((find_root(oath, above, now)?, domain_hash))
}

/// Walk up from an oath to the one its user signed. `above` holds its parent,
/// that oath's parent, and so on. Returns `None` for an oath without a parent.
///
/// Every oath on the way must still be active, so ending one stops everything
/// below it at once. None can be left out, because each names the next.
pub fn find_root<'info>(
    oath: &Oath,
    above: &'info [AccountInfo<'info>],
    now: i64,
) -> Result<Option<Account<'info, Oath>>> {
    let mut parent = oath.parent;
    let mut root = None;
    for info in above {
        require_keys_eq!(info.key(), parent, OathError::BrokenDelegationChain);
        // The account of a closed oath is empty.
        require_keys_eq!(*info.owner, crate::ID, OathError::ParentOathInactive);
        let next = Account::<Oath>::try_from(info)?;
        require!(next.is_active(now), OathError::ParentOathInactive);
        parent = next.parent;
        root = Some(next);
    }
    require_keys_eq!(parent, Pubkey::default(), OathError::BrokenDelegationChain);
    Ok(root)
}
