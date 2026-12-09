//! Removes terminal queries from replayed output.
//!
//! A renderer that replays old output answers any queries it contains, and the
//! answers would reach the program running now. Only replay is filtered; live
//! output still carries queries that a running program expects answered.

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
const ENQ: u8 = 0x05;

/// Window-report parameters of `CSI Ps t` that make a terminal answer.
const REPORTING_WINDOW_OPS: [&[u8]; 9] = [
    b"11", b"13", b"14", b"15", b"16", b"18", b"19", b"20", b"21",
];

/// Returns `bytes` without sequences that request an answer from the terminal.
///
/// Removes ENQ, device status and cursor position requests (`CSI n`), device
/// attribute requests (`CSI c`), mode requests (`CSI $ p`), version requests
/// (`CSI > q`), keyboard protocol queries (`CSI ? u`), reporting window
/// operations (`CSI t`), OSC requests with a `?` parameter, and DCS `+q` or
/// `$q` requests. An incomplete trailing sequence is kept unchanged.
#[must_use]
pub fn strip_queries(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut rest = bytes;
    while let Some(position) = rest.iter().position(|&byte| byte == ESC || byte == ENQ) {
        let (plain, tail) = rest.split_at(position);
        out.extend_from_slice(plain);
        if tail.first() == Some(&ENQ) {
            rest = tail.get(1..).unwrap_or_default();
            continue;
        }
        let Some((len, query)) = sequence(tail) else {
            out.extend_from_slice(tail);
            return out;
        };
        let (escape, after) = tail.split_at(len);
        if !query {
            out.extend_from_slice(escape);
        }
        rest = after;
    }
    out.extend_from_slice(rest);
    out
}

/// Measures the escape sequence at the start of `bytes` and reports whether it is a query.
///
/// Returns `None` when the sequence is not complete.
fn sequence(bytes: &[u8]) -> Option<(usize, bool)> {
    match bytes.get(1)? {
        b'[' => csi(bytes),
        b']' => string(bytes, true).map(|(len, body)| (len, osc_query(body))),
        b'P' => string(bytes, false).map(|(len, body)| (len, dcs_query(body))),
        // Any other escape is copied through; only its introducer is consumed here.
        _ => Some((1, false)),
    }
}

fn csi(bytes: &[u8]) -> Option<(usize, bool)> {
    let body = bytes.get(2..)?;
    let params_len = body.iter().position(|byte| !(0x30..=0x3f).contains(byte))?;
    let (params, rest) = body.split_at(params_len);
    let inter_len = rest.iter().position(|byte| !(0x20..=0x2f).contains(byte))?;
    let (inter, rest) = rest.split_at(inter_len);
    let &last = rest.first()?;
    if !(0x40..=0x7e).contains(&last) {
        // A malformed sequence is not interpreted; keep its introducer and move on.
        return Some((1, false));
    }
    let query = match (last, inter) {
        (b'n', _) | (b'c', []) | (b'p', b"$") => true,
        (b'q', []) => params.first() == Some(&b'>'),
        (b'u', []) => params == b"?",
        (b't', []) => {
            let first = params
                .split(|&byte| byte == b';')
                .next()
                .unwrap_or_default();
            REPORTING_WINDOW_OPS.contains(&first)
        }
        _ => false,
    };
    Some((2 + params_len + inter_len + 1, query))
}

/// Finds the end of an OSC or DCS string, returning its total length and body.
fn string(bytes: &[u8], bell_ends: bool) -> Option<(usize, &[u8])> {
    let body = bytes.get(2..)?;
    for (index, &byte) in body.iter().enumerate() {
        if byte == BEL && bell_ends {
            return Some((2 + index + 1, body.get(..index)?));
        }
        if byte == ESC && body.get(index + 1) == Some(&b'\\') {
            return Some((2 + index + 2, body.get(..index)?));
        }
    }
    None
}

fn osc_query(body: &[u8]) -> bool {
    body.split(|&byte| byte == b';')
        .skip(1)
        .any(|part| part == b"?")
}

fn dcs_query(body: &[u8]) -> bool {
    body.starts_with(b"+q") || body.starts_with(b"$q")
}

#[cfg(test)]
mod tests;
