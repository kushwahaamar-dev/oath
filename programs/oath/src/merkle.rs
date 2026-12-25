use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;

use crate::constants::{DOMAIN_LEAF_PREFIX, MAX_DOMAIN_LEN, MAX_MERKLE_PROOF_LEN};
use crate::errors::OathError;

/// Hash a domain into a Merkle leaf. Trims and lowercases first, so
/// "API.Stripe.com" and "api.stripe.com" give the same leaf.
pub fn domain_leaf(domain: &str) -> [u8; 32] {
    let normalized = domain.trim().to_ascii_lowercase();
    hashv(&[DOMAIN_LEAF_PREFIX, normalized.as_bytes()]).to_bytes()
}

/// Verify a sorted-pair SHA-256 Merkle proof that `node` sits under `root`.
/// `node` can be a leaf or the root of a subtree.
pub fn verify_merkle_proof(node: [u8; 32], proof: &[[u8; 32]], root: [u8; 32]) -> bool {
    let mut computed = node;
    for sibling in proof {
        computed = if computed <= *sibling {
            hashv(&[&computed, sibling]).to_bytes()
        } else {
            hashv(&[sibling, &computed]).to_bytes()
        };
    }
    computed == root
}

/// Check `domain` against the set committed at creation and return its leaf.
/// A zero root means the oath has no website limit.
pub fn check_domain(root: [u8; 32], domain: &str, proof: &[[u8; 32]]) -> Result<[u8; 32]> {
    require!(domain.len() <= MAX_DOMAIN_LEN, OathError::DomainTooLong);
    require!(
        proof.len() <= MAX_MERKLE_PROOF_LEN,
        OathError::MerkleProofTooDeep
    );
    let leaf = if domain.is_empty() {
        [0u8; 32]
    } else {
        domain_leaf(domain)
    };
    if root != [0u8; 32] {
        require!(
            !domain.is_empty() && verify_merkle_proof(leaf, proof, root),
            OathError::InvalidDomainProof
        );
    }
    Ok(leaf)
}

/// Check that a sub-oath's websites are a subset of its parent's: the same
/// set, or a subtree of the parent's Merkle tree.
pub fn check_domain_subset(
    child_root: [u8; 32],
    proof: &[[u8; 32]],
    parent_root: [u8; 32],
) -> Result<()> {
    if parent_root == [0u8; 32] {
        return Ok(());
    }
    require!(
        proof.len() <= MAX_MERKLE_PROOF_LEN,
        OathError::MerkleProofTooDeep
    );
    require!(
        child_root != [0u8; 32] && verify_merkle_proof(child_root, proof, parent_root),
        OathError::DelegationScopeExceeded
    );
    Ok(())
}
