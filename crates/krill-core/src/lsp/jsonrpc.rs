//! Bounded framing for JSON-RPC over LSP stdio.

use std::io::{self, BufRead, Read, Write};

use serde_json::Value;

/// Maximum JSON payload size in bytes.
pub const MAX_MESSAGE: usize = 64 << 20;
const MAX_HEADER_LINE: usize = 1024;

/// Reads one LSP message, or returns none if EOF precedes the end of the header.
///
/// # Errors
///
/// Returns invalid data for malformed headers or JSON, and propagates I/O errors.
pub fn read_message(reader: &mut impl BufRead) -> io::Result<Option<Value>> {
    let mut length = None;
    let mut line = Vec::new();
    loop {
        line.clear();
        let _read = reader
            .take((MAX_HEADER_LINE + 1) as u64)
            .read_until(b'\n', &mut line)?;
        if line.len() > MAX_HEADER_LINE {
            return Err(invalid("LSP header line exceeds the limit"));
        }
        if !line.ends_with(b"\n") {
            return Ok(None);
        }
        if line == b"\r\n" || line == b"\n" {
            break;
        }
        let text = std::str::from_utf8(&line).map_err(|_| invalid("invalid LSP header"))?;
        if let Some((name, value)) = text.split_once(':')
            && name.eq_ignore_ascii_case("Content-Length")
        {
            length = Some(parse_length(value)?);
        }
    }
    let length = length.ok_or_else(|| invalid("missing LSP Content-Length"))?;
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn parse_length(value: &str) -> io::Result<usize> {
    value
        .trim()
        .parse::<usize>()
        .ok()
        .filter(|length| *length <= MAX_MESSAGE)
        .ok_or_else(|| invalid("invalid LSP Content-Length"))
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

/// Writes and flushes one LSP message.
///
/// # Errors
///
/// Returns invalid data for an oversized message and propagates I/O errors.
pub fn write_message(writer: &mut impl Write, message: &Value) -> io::Result<()> {
    const HEADER_SPACE: usize = 40;
    let mut frame = vec![0; HEADER_SPACE];
    serde_json::to_writer(&mut frame, message)?;
    let length = frame.len() - HEADER_SPACE;
    if length > MAX_MESSAGE {
        return Err(invalid("LSP message exceeds the limit"));
    }
    let header = format!("Content-Length: {length}\r\n\r\n");
    let start = HEADER_SPACE - header.len();
    frame
        .get_mut(start..HEADER_SPACE)
        .ok_or_else(|| invalid("invalid LSP header length"))?
        .copy_from_slice(header.as_bytes());
    writer.write_all(
        frame
            .get(start..)
            .ok_or_else(|| invalid("invalid LSP frame"))?,
    )?;
    writer.flush()
}

#[cfg(test)]
mod tests {
    use std::io::{self, BufReader};

    use serde_json::json;

    use super::{MAX_MESSAGE, read_message, write_message};

    #[test]
    fn reads_back_to_back_messages() {
        let mut stream = &b"Content-Length: 1\r\n\r\n1Content-Length: 1\r\n\r\n2"[..];
        assert_eq!(read_message(&mut stream).unwrap(), Some(json!(1)));
        assert_eq!(read_message(&mut stream).unwrap(), Some(json!(2)));
        assert!(read_message(&mut stream).unwrap().is_none());
    }

    #[test]
    fn header_names_are_case_insensitive() {
        let mut stream = &b"content-length: 4\r\n\r\nnull"[..];
        assert_eq!(read_message(&mut stream).unwrap(), Some(json!(null)));
    }

    #[test]
    fn ignores_content_type() {
        let mut stream = &b"Content-Length: 1\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n0"[..];
        assert_eq!(read_message(&mut stream).unwrap(), Some(json!(0)));
    }

    #[test]
    fn rejects_missing_length() {
        assert_eq!(
            read_message(&mut &b"\r\n"[..]).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn rejects_oversized_length() {
        let header = format!("Content-Length: {}\r\n\r\n", MAX_MESSAGE + 1);
        assert_eq!(
            read_message(&mut header.as_bytes()).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn rejects_long_header_before_reading_the_entire_line() {
        let bytes = vec![b'x'; 4096];
        let mut stream = BufReader::with_capacity(128, bytes.as_slice());
        assert_eq!(
            read_message(&mut stream).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert!(stream.get_ref().len() > 2048);
    }

    #[test]
    fn eof_mid_body_is_unexpected() {
        let mut stream = &b"Content-Length: 4\r\n\r\nnu"[..];
        assert_eq!(
            read_message(&mut stream).unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
        );
        assert!(read_message(&mut &b"Content-Len"[..]).unwrap().is_none());
    }

    #[test]
    fn write_then_read_round_trips() {
        let message = json!({"id": 1, "jsonrpc": "2.0", "result": {"name": "한글"}});
        let mut stream = Vec::new();
        write_message(&mut stream, &message).unwrap();
        assert_eq!(read_message(&mut stream.as_slice()).unwrap(), Some(message));
    }
}
