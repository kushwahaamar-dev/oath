use anchor_lang::solana_program::hash::hashv;

use crate::constants::DOMAIN_LEAF_PREFIX;

/// Hash a normalized domain into a Merkle leaf.
/// Normalization trims ASCII whitespace and lowercases so "API.Stripe.com"
/// and "api.stripe.com" resolve to the same leaf.
pub fn domain_leaf(domain: &str) -> [u8; 32] {
    let normalized = domain.trim().to_ascii_lowercase();
    hashv(&[DOMAIN_LEAF_PREFIX, normalized.as_bytes()]).to_bytes()
}

/// Verify a sorted-pair SHA-256 Merkle inclusion proof.
pub fn verify_merkle_proof(leaf: [u8; 32], proof: &[[u8; 32]], expected_root: [u8; 32]) -> bool {
    let mut computed = leaf;
    for sibling in proof {
        computed = if computed <= *sibling {
            hashv(&[&computed, sibling]).to_bytes()
        } else {
            hashv(&[sibling, &computed]).to_bytes()
        };
    }
    computed == expected_root
}
