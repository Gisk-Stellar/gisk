#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, xdr::ToXdr, Address, Bytes, BytesN, Env, String,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    Predicate(bool),
    Disclosure(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub action_digest: BytesN<32>,
    pub expires_at: u64,
    pub gate_contract: Address,
    pub holder: Address,
    pub network_id: BytesN<32>,
    pub nonce: BytesN<32>,
    pub observed_at: u64,
    pub policy_id: String,
    pub policy_version: u32,
    pub recipient_id: String,
    pub result: Outcome,
    pub signer_key_id: u32,
    pub version: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub signer_key_id: u32,
    pub signer: BytesN<32>,
    pub recipient_id: String,
    pub policy_id: String,
    pub policy_version: u32,
}

#[contracttype]
enum Key {
    Config,
    Used(BytesN<32>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GateError {
    UnsupportedVersion = 1,
    WrongNetwork = 2,
    WrongGate = 3,
    WrongRecipient = 4,
    WrongPolicy = 5,
    UnknownKey = 6,
    Expired = 7,
    WrongHolder = 8,
    WrongAction = 9,
    Replayed = 10,
    Denied = 11,
}

pub fn message(env: &Env, r: &Receipt) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, b"gisk.receipt.v1");
    b.append(&r.clone().to_xdr(env));
    env.crypto().sha256(&b).into()
}

fn check(env: &Env, cfg: &Config, holder: &Address, action_digest: &BytesN<32>, r: &Receipt) -> Result<(), GateError> {
    if r.version != 1 {
        return Err(GateError::UnsupportedVersion);
    }
    if r.network_id != env.ledger().network_id() {
        return Err(GateError::WrongNetwork);
    }
    if r.gate_contract != env.current_contract_address() {
        return Err(GateError::WrongGate);
    }
    if r.recipient_id != cfg.recipient_id {
        return Err(GateError::WrongRecipient);
    }
    if r.policy_id != cfg.policy_id || r.policy_version != cfg.policy_version {
        return Err(GateError::WrongPolicy);
    }
    if r.signer_key_id != cfg.signer_key_id {
        return Err(GateError::UnknownKey);
    }
    if env.ledger().timestamp() >= r.expires_at {
        return Err(GateError::Expired);
    }
    if r.holder != *holder {
        return Err(GateError::WrongHolder);
    }
    if r.action_digest != *action_digest {
        return Err(GateError::WrongAction);
    }
    if env.storage().temporary().has(&Key::Used(r.nonce.clone())) {
        return Err(GateError::Replayed);
    }
    Ok(())
}

#[contract]
pub struct Gate;

#[contractimpl]
impl Gate {
    pub fn __constructor(env: Env, signer_key_id: u32, signer: BytesN<32>, recipient_id: String, policy_id: String, policy_version: u32) {
        let cfg = Config { signer_key_id, signer, recipient_id, policy_id, policy_version };
        env.storage().instance().set(&Key::Config, &cfg);
    }

    pub fn gate(env: Env, holder: Address, action_digest: BytesN<32>, receipt: Receipt, signature: BytesN<64>) -> Result<Outcome, GateError> {
        holder.require_auth();
        let cfg: Config = env.storage().instance().get(&Key::Config).unwrap();
        check(&env, &cfg, &holder, &action_digest, &receipt)?;
        env.crypto().ed25519_verify(&cfg.signer, &message(&env, &receipt).into(), &signature);
        if receipt.result == Outcome::Predicate(false) {
            return Err(GateError::Denied);
        }
        let used = Key::Used(receipt.nonce.clone());
        // ponytail: assumes ledgers close no faster than one per second, so the nonce outlives the receipt.
        let max_ttl = env.storage().max_ttl();
        let ttl = (receipt.expires_at - env.ledger().timestamp()).saturating_add(1).min(max_ttl as u64) as u32;
        env.storage().temporary().set(&used, &());
        env.storage().temporary().extend_ttl(&used, ttl, ttl);
        Ok(receipt.result)
    }
}

#[cfg(test)]
mod test;
