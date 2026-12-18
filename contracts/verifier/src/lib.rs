#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, Bytes, BytesN, Env,
};

const REPORT_BODY_LEN: u32 = 288;
const REPORT_SIG_LEN: u32 = 64;
const SIGNED_REPORT_LEN: u32 = REPORT_BODY_LEN + REPORT_SIG_LEN;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Signer,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierError {
    InvalidLength = 1,
}

#[contract]
pub struct VerifierContract;

#[contractimpl]
impl VerifierContract {
    pub fn __constructor(env: Env, admin: Address, signer: BytesN<32>) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Signer, &signer);
    }

    pub fn verify(
        env: Env,
        signed_report: Bytes,
        _sender: Address,
    ) -> Result<Bytes, VerifierError> {
        if signed_report.len() != SIGNED_REPORT_LEN {
            return Err(VerifierError::InvalidLength);
        }

        let body = signed_report.slice(0..REPORT_BODY_LEN);
        let sig_bytes = signed_report.slice(REPORT_BODY_LEN..SIGNED_REPORT_LEN);
        let mut sig_arr = [0u8; 64];
        sig_bytes.copy_into_slice(&mut sig_arr);
        let signature = BytesN::from_array(&env, &sig_arr);

        let signer: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::Signer)
            .expect("verifier signer not initialized");

        env.crypto().ed25519_verify(&signer, &body, &signature);

        Ok(body)
    }

    pub fn signer(env: Env) -> BytesN<32> {
        env.storage()
            .instance()
            .get(&DataKey::Signer)
            .expect("verifier signer not initialized")
    }

    pub fn set_signer(env: Env, signer: BytesN<32>) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("verifier admin not initialized");
        admin.require_auth();
        env.storage().instance().set(&DataKey::Signer, &signer);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    // Shared deterministic vector produced by packages/core/src/report.test.ts.
    const VECTOR_PUBKEY_HEX: &str =
        "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664";
    const VECTOR_BODY_HEX: &str = concat!(
        "000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a",
        "0000000000000000000000000000000000000000000000000000000067636200",
        "0000000000000000000000000000000000000000000000000000000067636200",
        "0000000000000000000000000000000000000000000000000000000000000000",
        "0000000000000000000000000000000000000000000000000000000000000000",
        "00000000000000000000000000000000000000000000000000000000678aef00",
        "00000000000000000000000000000000000000000000000003782dace9d90000",
        "0000000000000000000000000000000000000000000000000377d2b9d95ec000",
        "0000000000000000000000000000000000000000000000000378889ffa534000",
    );
    const VECTOR_SIG_HEX: &str = concat!(
        "462b7b0578215508b49d9e50310fd2879608311640bf0db2946ce7aefd5a4dd9",
        "f014501d972897b13b7f9fe678791e5aef0b3884523b5710726acb68518a2107",
    );

    fn decode_hex<const N: usize>(hex: &str) -> [u8; N] {
        let bytes = hex.as_bytes();
        assert_eq!(bytes.len(), N * 2);
        let mut out = [0u8; N];
        let hex_val = |b: u8| match b {
            b'0'..=b'9' => b - b'0',
            b'a'..=b'f' => b - b'a' + 10,
            b'A'..=b'F' => b - b'A' + 10,
            _ => panic!("invalid hex byte"),
        };
        for i in 0..N {
            out[i] = (hex_val(bytes[2 * i]) << 4) | hex_val(bytes[2 * i + 1]);
        }
        out
    }

    fn setup_verifier(env: &Env) -> (Address, VerifierContractClient<'_>, BytesN<32>) {
        let admin = Address::generate(env);
        let signer = BytesN::from_array(env, &decode_hex::<32>(VECTOR_PUBKEY_HEX));
        let contract_id = env.register(VerifierContract, (&admin, &signer));
        let client = VerifierContractClient::new(env, &contract_id);
        (admin, client, signer)
    }

    fn vector_signed_report(env: &Env) -> (Bytes, Bytes) {
        let body_arr = decode_hex::<288>(VECTOR_BODY_HEX);
        let sig_arr = decode_hex::<64>(VECTOR_SIG_HEX);
        let mut full = [0u8; 352];
        full[..288].copy_from_slice(&body_arr);
        full[288..].copy_from_slice(&sig_arr);
        (Bytes::from_slice(env, &full), Bytes::from_slice(env, &body_arr))
    }

    #[test]
    fn valid_signature_echoes_body_and_matches_ts_vector() {
        let env = Env::default();
        let (_admin, client, signer) = setup_verifier(&env);
        assert_eq!(client.signer(), signer);

        let (signed, expected_body) = vector_signed_report(&env);
        let sender = Address::generate(&env);
        let returned = client.verify(&signed, &sender);
        assert_eq!(returned, expected_body);
    }

    #[test]
    #[should_panic]
    fn tampered_body_fails_verification() {
        let env = Env::default();
        let (_admin, client, _signer) = setup_verifier(&env);

        let (mut signed, _) = vector_signed_report(&env);
        let flipped = signed.get(200).unwrap() ^ 0x01;
        signed.set(200, flipped);

        let sender = Address::generate(&env);
        client.verify(&signed, &sender);
    }

    #[test]
    #[should_panic]
    fn tampered_signature_fails_verification() {
        let env = Env::default();
        let (_admin, client, _signer) = setup_verifier(&env);

        let (mut signed, _) = vector_signed_report(&env);
        let flipped = signed.get(350).unwrap() ^ 0x01;
        signed.set(350, flipped);

        let sender = Address::generate(&env);
        client.verify(&signed, &sender);
    }

    #[test]
    fn wrong_length_returns_invalid_length_error() {
        let env = Env::default();
        let (_admin, client, _signer) = setup_verifier(&env);
        let sender = Address::generate(&env);

        let too_short = Bytes::from_slice(&env, &[0u8; 288]);
        let res = client.try_verify(&too_short, &sender);
        assert_eq!(res, Err(Ok(VerifierError::InvalidLength)));

        let too_long = Bytes::from_slice(&env, &[0u8; 353]);
        let res_long = client.try_verify(&too_long, &sender);
        assert_eq!(res_long, Err(Ok(VerifierError::InvalidLength)));
    }

    #[test]
    fn admin_can_rotate_signer() {
        let env = Env::default();
        env.mock_all_auths();
        let (_admin, client, _signer) = setup_verifier(&env);

        let new_signer = BytesN::from_array(&env, &[0x42u8; 32]);
        client.set_signer(&new_signer);
        assert_eq!(client.signer(), new_signer);
    }

    #[test]
    #[should_panic]
    fn non_admin_cannot_set_signer() {
        let env = Env::default();
        let (_admin, client, _signer) = setup_verifier(&env);

        let new_signer = BytesN::from_array(&env, &[0x42u8; 32]);
        client.set_signer(&new_signer);
    }
}
