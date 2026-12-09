//! Wire tests for remote pairing and encryption.
#![expect(clippy::expect_used, reason = "Tests fail at the operation that broke")]

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_protocol::remote::{
    Intro, IntroReply, KeyPair, PairOffer, RemoteError, SecureChannel, initiate, respond,
};

fn offer() -> PairOffer {
    PairOffer {
        addresses: vec!["192.168.0.5:7731".into(), "100.64.1.2:7731".into()],
        daemon_key: [11; 32],
        secret: [29; 32],
        expires_at: 1_900_000_000,
    }
}

#[test]
fn offer_uri_roundtrip() {
    let offer = offer();
    assert!(PairOffer::parse(&offer.to_uri()).is_ok_and(|decoded| decoded == offer));
}

#[test]
fn offer_parse_rejects_bad_version() {
    let uri = offer().to_uri().replacen("v=1", "v=2", 1);
    assert!(matches!(
        PairOffer::parse(&uri),
        Err(RemoteError::InvalidUri(_))
    ));
}

#[test]
fn offer_parse_rejects_short_key() {
    let offer = offer();
    let uri = offer.to_uri().replacen(
        &URL_SAFE_NO_PAD.encode(offer.daemon_key),
        &URL_SAFE_NO_PAD.encode([11; 31]),
        1,
    );
    assert!(matches!(
        PairOffer::parse(&uri),
        Err(RemoteError::InvalidUri(_))
    ));
}

fn channels(intro: &Intro) -> (SecureChannel, SecureChannel) {
    let daemon = KeyPair::generate().expect("daemon key");
    let device = KeyPair::generate().expect("device key");
    let (initiator, first) = initiate(&daemon.public, &device, intro).expect("initiate");
    let (responder, peer, received) = respond(&daemon, &first).expect("respond");
    assert_eq!(peer, device.public);
    assert!(&received == intro);
    let accepted = IntroReply::Accepted {
        device_id: "d1".into(),
    };
    let (server, reply) = responder.finish(&accepted).expect("finish responder");
    let (client, received) = initiator.finish(&reply).expect("finish initiator");
    assert_eq!(received, accepted);
    (client, server)
}

fn exchange(sender: &mut SecureChannel, receiver: &mut SecureChannel, plain: &[u8]) {
    let messages = sender.seal(plain).expect("seal");
    let decoded: Vec<u8> = messages
        .iter()
        .flat_map(|message| receiver.open(message).expect("open"))
        .collect();
    assert_eq!(decoded, plain);
}

#[test]
fn handshake_pairs_and_exchanges() {
    let (mut client, mut server) = channels(&Intro::Pair {
        secret: "pairing-secret".into(),
        device_name: "phone".into(),
    });
    exchange(&mut client, &mut server, b"hello");
    exchange(&mut server, &mut client, b"hello");
}

#[test]
fn handshake_with_wrong_daemon_key_fails() {
    let daemon = KeyPair::generate().expect("daemon key");
    let wrong = KeyPair::generate().expect("wrong daemon key");
    let device = KeyPair::generate().expect("device key");
    let (_initiator, first) = initiate(&wrong.public, &device, &Intro::Resume).expect("initiate");
    assert!(matches!(respond(&daemon, &first), Err(RemoteError::Crypto)));
}

#[test]
fn seal_open_roundtrip_large() {
    let (mut client, mut server) = channels(&Intro::Resume);
    let plain: Vec<u8> = (0..=u8::MAX).cycle().take(200_000).collect();
    let messages = client.seal(&plain).expect("seal");
    assert_eq!(messages.len(), 4);
    let decoded: Vec<u8> = messages
        .iter()
        .flat_map(|message| server.open(message).expect("open"))
        .collect();
    assert_eq!(decoded, plain);
}

#[test]
fn open_rejects_tampered_and_replayed() {
    let (mut client, mut server) = channels(&Intro::Resume);
    let message = client.seal(b"hello").expect("seal").pop().expect("message");
    let mut tampered = message.clone();
    *tampered.first_mut().expect("ciphertext byte") ^= 1;
    assert!(matches!(server.open(&tampered), Err(RemoteError::Crypto)));
    assert_eq!(server.open(&message).expect("original"), b"hello");
    assert!(matches!(server.open(&message), Err(RemoteError::Crypto)));
}
