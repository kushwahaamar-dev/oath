use anchor_lang::prelude::*;

use crate::constants::MAX_DELEGATION_DEPTH;
use crate::errors::OathError;
use crate::state::{DelegationLink, Oath};

/// Find the root oath above a sub-oath. `chain` holds one (delegation link,
/// parent oath) pair per level. Returns `None` when it is empty, which means
/// the oath stands on its own.
///
/// Every oath on the way must still be active, so ending one stops everything
/// below it at once, without waiting for `cascade_revoke_delegated`.
pub fn find_root<'info>(
    oath: Pubkey,
    chain: &'info [AccountInfo<'info>],
    now: i64,
) -> Result<Option<Account<'info, Oath>>> {
    require!(
        chain.len().is_multiple_of(2) && chain.len() / 2 <= MAX_DELEGATION_DEPTH as usize,
        OathError::BrokenDelegationChain
    );
    let mut child = oath;
    let mut root = None;
    for pair in chain.chunks_exact(2) {
        let link = Account::<DelegationLink>::try_from(&pair[0])?;
        let parent = Account::<Oath>::try_from(&pair[1])?;
        require!(
            link.child_oath == child && link.parent_oath == parent.key(),
            OathError::BrokenDelegationChain
        );
        require!(parent.is_active(now), OathError::ParentOathInactive);
        child = parent.key();
        root = Some(parent);
    }
    Ok(root)
}
