//! Lists terminals using a pairing URI read from standard input.

use std::error::Error;
use std::io::{self, Write};
use std::time::Duration;

use krill_client::Client;
use krill_protocol::api::{self, Empty, LsResult};
use krill_protocol::remote::{KeyPair, PairOffer};

fn main() -> Result<(), Box<dyn Error>> {
    let input = io::stdin();
    let mut uri = String::new();
    let _count = input.read_line(&mut uri)?;
    let offer = PairOffer::parse(uri.trim())?;
    let paired = Client::pair(
        &offer,
        "remote-ls",
        KeyPair::generate()?,
        Duration::from_secs(5),
    )?;
    drop(uri);

    let client = Client::connect_remote(&paired.target)?;
    let result: LsResult = client.call(api::LS, &Empty {})?;
    {
        let mut output = io::stdout().lock();
        writeln!(output, "{}", serde_json::to_string(&result)?)?;
        output.flush()?;
    }
    if std::env::args().nth(1).as_deref() == Some("--hold") {
        let _count = input.read_line(&mut String::new())?;
    }
    Ok(())
}
