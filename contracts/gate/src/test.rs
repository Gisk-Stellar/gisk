extern crate std;
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::testutils::{Address as _, Ledger};

const NOW: u64 = 1_796_644_800;
const TESTNET: &str = "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472";

fn hex<const N: usize>(s: &str) -> [u8; N] {
    let mut out = [0u8; N];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap();
    }
    out
}

fn vector_receipt(env: &Env, file: &str) -> (serde_json::Value, Receipt) {
    let v: serde_json::Value = serde_json::from_str(file).unwrap();
    let r = &v["receipt"];
    let s = |k: &str| r[k].as_str().unwrap();
    let result = match r["result"]["predicate"].as_bool() {
        Some(p) => Outcome::Predicate(p),
        None => Outcome::Disclosure(BytesN::from_array(env, &hex(r["result"]["disclosureDigest"].as_str().unwrap()))),
    };
    let receipt = Receipt {
        action_digest: BytesN::from_array(env, &hex(s("actionDigest"))),
        expires_at: r["expiresAt"].as_u64().unwrap(),
        gate_contract: Address::from_str(env, s("gateContract")),
        holder: Address::from_str(env, s("holder")),
        network_id: BytesN::from_array(env, &hex(s("networkId"))),
        nonce: BytesN::from_array(env, &hex(s("nonce"))),
        observed_at: r["observedAt"].as_u64().unwrap(),
        policy_id: String::from_str(env, s("policyId")),
        policy_version: r["policyVersion"].as_u64().unwrap() as u32,
        recipient_id: String::from_str(env, s("recipientId")),
        result,
        signer_key_id: r["signerKeyId"].as_u64().unwrap() as u32,
        version: r["version"].as_u64().unwrap() as u32,
    };
    (v, receipt)
}

#[test]
fn typescript_vectors_rebuild_the_same_message_and_signature_verifies() {
    let env = Env::default();
    for file in [include_str!("../../../vectors/receipt_v1.json"), include_str!("../../../vectors/receipt_v1_disclosure.json")] {
        let (v, receipt) = vector_receipt(&env, file);
        let msg = message(&env, &receipt);
        assert_eq!(msg.to_array(), hex::<32>(v["messageHex"].as_str().unwrap()));
        let pk = BytesN::from_array(&env, &hex(v["publicKeyHex"].as_str().unwrap()));
        let sig = BytesN::from_array(&env, &hex(v["signatureHex"].as_str().unwrap()));
        env.crypto().ed25519_verify(&pk, &msg.into(), &sig);
    }
}

struct T {
    env: Env,
    gate: GateClient<'static>,
    id: Address,
    signer: SigningKey,
    holder: Address,
}

fn setup_with(mock_auth: bool) -> T {
    let env = Env::default();
    if mock_auth {
        env.mock_all_auths();
    }
    env.ledger().with_mut(|l| {
        l.network_id = hex(TESTNET);
        l.timestamp = NOW;
    });
    let signer = SigningKey::from_bytes(&[7u8; 32]);
    let pk = BytesN::from_array(&env, &signer.verifying_key().to_bytes());
    let id = env.register(Gate, (1u32, pk, String::from_str(&env, "acme-exchange"), String::from_str(&env, "kyc-basic"), 1u32));
    let gate = GateClient::new(&env, &id);
    let holder = Address::generate(&env);
    T { env, gate, id, signer, holder }
}

fn setup() -> T {
    setup_with(true)
}

fn receipt(t: &T, nonce: u8) -> Receipt {
    Receipt {
        action_digest: BytesN::from_array(&t.env, &[0x33; 32]),
        expires_at: NOW + 600,
        gate_contract: t.id.clone(),
        holder: t.holder.clone(),
        network_id: BytesN::from_array(&t.env, &hex(TESTNET)),
        nonce: BytesN::from_array(&t.env, &[nonce; 32]),
        observed_at: NOW - 5,
        policy_id: String::from_str(&t.env, "kyc-basic"),
        policy_version: 1,
        recipient_id: String::from_str(&t.env, "acme-exchange"),
        result: Outcome::Predicate(true),
        signer_key_id: 1,
        version: 1,
    }
}

fn sign(t: &T, r: &Receipt) -> BytesN<64> {
    BytesN::from_array(&t.env, &t.signer.sign(&message(&t.env, r).to_array()).to_bytes())
}

type Call = Result<Result<Outcome, soroban_sdk::ConversionError>, Result<GateError, soroban_sdk::InvokeError>>;

fn call(t: &T, holder: &Address, r: &Receipt, sig: &BytesN<64>) -> Call {
    t.gate.try_gate(holder, &r.action_digest, r, sig)
}

fn signed_and_called(t: &T, r: &Receipt) -> Call {
    call(t, &t.holder, r, &sign(t, r))
}

#[test]
fn valid_receipt_passes_with_holder_auth() {
    let t = setup();
    let r = receipt(&t, 1);
    assert_eq!(t.gate.gate(&t.holder, &r.action_digest, &r, &sign(&t, &r)), Outcome::Predicate(true));
    assert_eq!(t.env.auths()[0].0, t.holder);
    let mut d = receipt(&t, 2);
    d.result = Outcome::Disclosure(BytesN::from_array(&t.env, &[0xdd; 32]));
    assert_eq!(signed_and_called(&t, &d), Ok(Ok(d.result.clone())));
}

#[test]
fn missing_holder_auth_fails() {
    let t = setup_with(false);
    let r = receipt(&t, 1);
    assert!(signed_and_called(&t, &r).is_err());
}

#[test]
fn altered_receipts_fail_the_signature() {
    let t = setup();
    let base = receipt(&t, 1);
    let sig = sign(&t, &base);
    let mut alterations = std::vec::Vec::new();
    let mut r = base.clone();
    r.observed_at -= 1;
    alterations.push(r);
    let mut r = base.clone();
    r.expires_at += 60;
    alterations.push(r);
    let mut r = base.clone();
    r.nonce = BytesN::from_array(&t.env, &[9; 32]);
    alterations.push(r);
    let mut r = base.clone();
    r.result = Outcome::Disclosure(BytesN::from_array(&t.env, &[0xdd; 32]));
    alterations.push(r);
    let mut r = base.clone();
    r.action_digest = BytesN::from_array(&t.env, &[0x34; 32]);
    alterations.push(r);
    for altered in alterations.iter() {
        let res = call(&t, &t.holder, altered, &sig);
        assert!(matches!(res, Err(Err(_))), "{:?}", altered);
    }
    let other = SigningKey::from_bytes(&[8u8; 32]);
    let forged = BytesN::from_array(&t.env, &other.sign(&message(&t.env, &base).to_array()).to_bytes());
    assert!(matches!(call(&t, &t.holder, &base, &forged), Err(Err(_))));
    assert_eq!(call(&t, &t.holder, &base, &sig), Ok(Ok(Outcome::Predicate(true))));
}

#[test]
fn expired_receipts_fail() {
    let t = setup();
    let mut r = receipt(&t, 1);
    r.expires_at = NOW;
    assert_eq!(signed_and_called(&t, &r), Err(Ok(GateError::Expired)));
    let r = receipt(&t, 2);
    let sig = sign(&t, &r);
    t.env.ledger().with_mut(|l| l.timestamp = NOW + 600);
    assert_eq!(call(&t, &t.holder, &r, &sig), Err(Ok(GateError::Expired)));
}

#[test]
fn wrong_holder_fails() {
    let t = setup();
    let r = receipt(&t, 1);
    let other = Address::generate(&t.env);
    assert_eq!(call(&t, &other, &r, &sign(&t, &r)), Err(Ok(GateError::WrongHolder)));
}

#[test]
fn replayed_receipt_fails() {
    let t = setup();
    let r = receipt(&t, 1);
    let sig = sign(&t, &r);
    assert_eq!(call(&t, &t.holder, &r, &sig), Ok(Ok(Outcome::Predicate(true))));
    assert_eq!(call(&t, &t.holder, &r, &sig), Err(Ok(GateError::Replayed)));
}

#[test]
fn distinct_nonces_each_pass_once() {
    let t = setup();
    let (a, b) = (receipt(&t, 1), receipt(&t, 2));
    assert_eq!(signed_and_called(&t, &a), Ok(Ok(Outcome::Predicate(true))));
    assert_eq!(signed_and_called(&t, &b), Ok(Ok(Outcome::Predicate(true))));
    assert_eq!(signed_and_called(&t, &a), Err(Ok(GateError::Replayed)));
}

#[test]
fn misbound_receipts_fail_with_their_reason() {
    let t = setup();
    type Case = (fn(&T, &mut Receipt), GateError);
    let cases: [Case; 8] = [
        (|t, r| r.network_id = BytesN::from_array(&t.env, &[0; 32]), GateError::WrongNetwork),
        (|t, r| r.gate_contract = Address::generate(&t.env), GateError::WrongGate),
        (|t, r| r.recipient_id = String::from_str(&t.env, "beta-lender"), GateError::WrongRecipient),
        (|t, r| r.policy_id = String::from_str(&t.env, "kyc-plus"), GateError::WrongPolicy),
        (|_, r| r.policy_version = 2, GateError::WrongPolicy),
        (|_, r| r.signer_key_id = 2, GateError::UnknownKey),
        (|_, r| r.version = 2, GateError::UnsupportedVersion),
        (|_, r| r.result = Outcome::Predicate(false), GateError::Denied),
    ];
    for (i, (edit, want)) in cases.iter().enumerate() {
        let mut r = receipt(&t, 10 + i as u8);
        edit(&t, &mut r);
        assert_eq!(signed_and_called(&t, &r), Err(Ok(*want)), "case {}", i);
    }
    let r = receipt(&t, 30);
    let wrong_action = BytesN::from_array(&t.env, &[0x99; 32]);
    assert_eq!(t.gate.try_gate(&t.holder, &wrong_action, &r, &sign(&t, &r)), Err(Ok(GateError::WrongAction)));
}

#[test]
fn a_denied_receipt_does_not_consume_its_nonce() {
    let t = setup();
    let mut r = receipt(&t, 1);
    r.result = Outcome::Predicate(false);
    assert_eq!(signed_and_called(&t, &r), Err(Ok(GateError::Denied)));
    let ok = receipt(&t, 1);
    assert_eq!(signed_and_called(&t, &ok), Ok(Ok(Outcome::Predicate(true))));
}

#[test]
fn a_far_future_expiry_still_blocks_replay_after_many_ledgers() {
    let t = setup();
    let mut r = receipt(&t, 1);
    r.expires_at = NOW + (1u64 << 32) + 10;
    let sig = sign(&t, &r);
    assert_eq!(call(&t, &t.holder, &r, &sig), Ok(Ok(Outcome::Predicate(true))));
    t.env.ledger().with_mut(|l| {
        l.sequence_number += 1_000;
        l.timestamp += 5_000;
    });
    assert_eq!(call(&t, &t.holder, &r, &sig), Err(Ok(GateError::Replayed)));
}
