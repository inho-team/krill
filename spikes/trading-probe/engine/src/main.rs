// 버리는 시험 E1: 계속 도는 엔진 흉내. 127.0.0.1에만 열고, 줄 단위 JSON으로 말한다.
// 확인하려는 것: 토큰 확인, 번호를 붙인 캔들 이벤트, 끊긴 뒤 번호로 이어 받기, 요청과 응답의 지연.
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// 끊긴 동안의 이벤트를 다시 보내려고 쥐고 있는 개수
const KEEP: usize = 10_000;

struct Feed {
    next_seq: u64,
    kept: VecDeque<(u64, String)>,
    subs: Vec<TcpStream>,
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
}

/// `"key":"값"` 또는 `"key":숫자`에서 값을 꺼낸다. 시험용이라 중첩과 이스케이프는 다루지 않는다.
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
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("포트를 열 수 없다");
    println!("listening 127.0.0.1:{port} pid={}", std::process::id());
    let feed = Arc::new(Mutex::new(Feed { next_seq: 1, kept: VecDeque::new(), subs: Vec::new() }));

    // 가짜 캔들을 일정 간격으로 만든다. 값은 번호로 정해져 다시 돌려도 같다.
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
            // 쓰지 못한 연결은 버린다.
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
    // 첫 줄은 hello여야 한다. 토큰이 다르면 이유만 알리고 닫는다.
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
                // after 다음 번호부터 쥐고 있는 것을 먼저 보내고, 같은 잠금 안에서 구독에 넣는다(사이에 빠지는 것이 없게).
                let after: u64 = field(&line, "after").and_then(|v| v.parse().ok()).unwrap_or(0);
                let mut f = feed.lock().unwrap();
                let oldest = f.kept.front().map(|k| k.0).unwrap_or(f.next_seq);
                if after != 0 && after + 1 < oldest {
                    // 이어 줄 수 없으면 조용히 건너뛰지 않고 알린다.
                    let _ = writeln!(stream, "{{\"type\":\"gap\",\"from\":{},\"to\":{}}}", after + 1, oldest - 1);
                }
                let start = if after == 0 { f.next_seq } else { after + 1 };
                let replay: String = f.kept.iter().filter(|k| k.0 >= start).map(|k| k.1.as_str()).collect();
                if stream.write_all(replay.as_bytes()).is_ok() {
                    f.subs.push(stream.try_clone().unwrap());
                }
            }
            other => {
                // 모르는 요청은 넘기지 않고 받은 종류를 담아 돌려준다.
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
            // 토큰은 명령줄에 남지 않게 환경 변수로 받는다.
            let token = std::env::var("PROBE_TOKEN").expect("PROBE_TOKEN이 없다");
            serve(port, token, every);
        }
        // 한 번 돌고 끝나는 명령의 흉내(백테스트 자리). 시작 시간을 재려는 것이다.
        Some("once") => println!("{{\"type\":\"result\",\"atMs\":{}}}", now_ms()),
        _ => {
            eprintln!("usage: trading-probe serve [--port N] [--every-ms N] | once");
            std::process::exit(2);
        }
    }
}
