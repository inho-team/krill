// Throwaway test E1: imitation of an engine that keeps running. Opens only on 127.0.0.1 and talks in line-delimited JSON.
// To check: token check, numbered candle events, continuing by number after a drop, and request and response latency.
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Number of events held to send again after a drop
const KEEP: usize = 10_000;

struct Feed {
    next_seq: u64,
    kept: VecDeque<(u64, String)>,
    subs: Vec<TcpStream>,
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
}

/// Takes the value out of `"key":"value"` or `"key":number`. For tests, so nesting and escapes are not handled.
fn field<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let at = line.find(&format!("\"{key}\":"))? + key.len() + 3;
    let rest = line[at..].trim_start();
    if let Some(r) = rest.strip_prefix('"') {
        Some(&r[..r.find('"')?])
    } else {
        let end = rest.find(|c| c == ',' || c == '}').unwrap_or(rest.len());
        Some(rest[..end].trim())
    }
}

fn serve(port: u16, token: String, every_ms: u64) {
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("cannot open the port");
    println!("listening 127.0.0.1:{port} pid={}", std::process::id());
    let feed = Arc::new(Mutex::new(Feed { next_seq: 1, kept: VecDeque::new(), subs: Vec::new() }));

    // Makes fake candles at a fixed interval. Values are determined by number, so they are the same when run again.
    {
        let feed = feed.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(every_ms));
            let mut f = feed.lock().unwrap();
            let seq = f.next_seq;
            f.next_seq += 1;
            let close = 10_000 + (seq * 7919 % 500) as i64;
            let line = format!(
                "{{\"type\":\"candle\",\"seq\":{seq},\"sentMs\":{},\"close\":{close}}}\n",
                now_ms()
            );
            f.kept.push_back((seq, line.clone()));
            if f.kept.len() > KEEP {
                f.kept.pop_front();
            }
            // Drop connections that could not be written to.
            f.subs.retain_mut(|s| s.write_all(line.as_bytes()).is_ok());
        });
    }

    for stream in listener.incoming().flatten() {
        let feed = feed.clone();
        let token = token.clone();
        thread::spawn(move || client(stream, feed, token));
    }
}

fn client(mut stream: TcpStream, feed: Arc<Mutex<Feed>>, token: String) {
    stream.set_nodelay(true).ok();
    let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
    // The first line must be hello. If the token differs, only tell the reason and close.
    let Some(Ok(first)) = lines.next() else { return };
    if field(&first, "type") != Some("hello") || field(&first, "token") != Some(token.as_str()) {
        let _ = stream.write_all(b"{\"type\":\"error\",\"code\":\"unauthorized\"}\n");
        return;
    }
    let _ = stream.write_all(b"{\"type\":\"hello\",\"api\":1,\"engine\":\"trading-probe 0.0.0\"}\n");

    for line in lines.map_while(Result::ok) {
        match field(&line, "type") {
            Some("ping") => {
                let id = field(&line, "reqId").unwrap_or("0");
                let _ = writeln!(stream, "{{\"type\":\"pong\",\"reqId\":{id},\"atMs\":{}}}", now_ms());
            }
            Some("subscribe") => {
                // First send what is held from the number after `after`, and add to subscribers under the same lock (so that nothing is missed in between).
                let after: u64 = field(&line, "after").and_then(|v| v.parse().ok()).unwrap_or(0);
                let mut f = feed.lock().unwrap();
                let oldest = f.kept.front().map(|k| k.0).unwrap_or(f.next_seq);
                if after != 0 && after + 1 < oldest {
                    // If it cannot continue, tell so instead of silently skipping.
                    let _ = writeln!(stream, "{{\"type\":\"gap\",\"from\":{},\"to\":{}}}", after + 1, oldest - 1);
                }
                let start = if after == 0 { f.next_seq } else { after + 1 };
                let replay: String = f.kept.iter().filter(|k| k.0 >= start).map(|k| k.1.as_str()).collect();
                if stream.write_all(replay.as_bytes()).is_ok() {
                    f.subs.push(stream.try_clone().unwrap());
                }
            }
            other => {
                // Do not pass over unknown requests, but return the kind received.
                let _ = writeln!(stream, "{{\"type\":\"error\",\"code\":\"unknown_request\",\"got\":\"{}\"}}", other.unwrap_or(""));
            }
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let get = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    match args.get(1).map(String::as_str) {
        Some("serve") => {
            let port = get("--port").and_then(|p| p.parse().ok()).unwrap_or(47930);
            let every = get("--every-ms").and_then(|p| p.parse().ok()).unwrap_or(20);
            // The token is taken from an environment variable so that it does not remain on the command line.
            let token = std::env::var("PROBE_TOKEN").expect("PROBE_TOKEN is missing");
            serve(port, token, every);
        }
        // Imitation of a command that runs once and ends (in place of a backtest). It is for measuring start time.
        Some("once") => println!("{{\"type\":\"result\",\"atMs\":{}}}", now_ms()),
        _ => {
            eprintln!("usage: trading-probe serve [--port N] [--every-ms N] | once");
            std::process::exit(2);
        }
    }
}
