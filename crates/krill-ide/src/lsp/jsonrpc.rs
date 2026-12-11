//! Bounded framing for JSON-RPC over LSP stdio.

use std::io::{self, BufRead, Read, Write};

use serde_json::Value;

/// Maximum JSON payload size in bytes.
pub const MAX_MESSAGE: usize = 64 << 20;
const MAX_HEADER_LINE: usize = 1024;
const HEADER_SPACE: usize = 40;

/// A fully consumed LSP frame.
#[derive(Debug, PartialEq)]
pub enum Frame {
    /// A message within the payload limit.
    Message(Value),
    /// A discarded oversized payload, with enough of its envelope to reject one request.
    Oversized {
        /// The ID, if a scalar ID of at most 4 KiB was recovered.
        id: Option<Value>,
        /// Whether the envelope contains a method field.
        request: bool,
    },
}

mod envelope;

/// Reads one LSP message, or returns none if EOF precedes the end of the header.
///
/// # Errors
///
/// Returns invalid data for malformed headers or JSON, and propagates I/O errors.
pub fn read_message(reader: &mut impl BufRead) -> io::Result<Option<Frame>> {
    let Some(length) = read_header(reader)? else {
        return Ok(None);
    };
    let mut body = reader.take(length);
    if length > MAX_MESSAGE as u64 {
        let oversized = envelope::discard(&mut body)?;
        check_complete(body.limit())?;
        return Ok(Some(oversized));
    }
    let mut bytes = Vec::new();
    let _read = body.read_to_end(&mut bytes)?;
    check_complete(body.limit())?;
    serde_json::from_slice(&bytes)
        .map(|message| Some(Frame::Message(message)))
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn read_header(reader: &mut impl BufRead) -> io::Result<Option<u64>> {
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
            length = Some(
                value
                    .trim()
                    .parse()
                    .map_err(|_| invalid("invalid LSP Content-Length"))?,
            );
        }
    }
    length
        .map(Some)
        .ok_or_else(|| invalid("missing LSP Content-Length"))
}

fn check_complete(remaining: u64) -> io::Result<()> {
    if remaining == 0 {
        Ok(())
    } else {
        Err(io::ErrorKind::UnexpectedEof.into())
    }
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

/// Writes and flushes one LSP message.
///
/// # Errors
///
/// Returns [`io::ErrorKind::FileTooLarge`] before writing any bytes for an oversized message.
pub fn write_message(writer: &mut impl Write, message: &Value) -> io::Result<()> {
    let mut buffer = FrameBuffer(vec![0; HEADER_SPACE]);
    serde_json::to_writer(&mut buffer, message)?;
    let mut frame = buffer.0;
    let length = frame.len() - HEADER_SPACE;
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

struct FrameBuffer(Vec<u8>);

impl Write for FrameBuffer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_MESSAGE + HEADER_SPACE - self.0.len() {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "LSP message exceeds the limit",
            ));
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::io::{self, BufReader};

    use serde_json::json;

    use super::{Frame, MAX_MESSAGE, read_message, write_message};

    #[test]
    fn reads_back_to_back_messages() {
        let mut stream = &b"Content-Length: 1\r\n\r\n1Content-Length: 1\r\n\r\n2"[..];
        assert_eq!(
            read_message(&mut stream).unwrap(),
            Some(Frame::Message(json!(1)))
        );
        assert_eq!(
            read_message(&mut stream).unwrap(),
            Some(Frame::Message(json!(2)))
        );
        assert!(read_message(&mut stream).unwrap().is_none());
    }

    #[test]
    fn header_names_are_case_insensitive() {
        let mut stream = &b"content-length: 4\r\n\r\nnull"[..];
        assert_eq!(
            read_message(&mut stream).unwrap(),
            Some(Frame::Message(json!(null)))
        );
    }

    #[test]
    fn ignores_content_type() {
        let mut stream = &b"Content-Length: 1\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n0"[..];
        assert_eq!(
            read_message(&mut stream).unwrap(),
            Some(Frame::Message(json!(0)))
        );
    }

    #[test]
    fn rejects_missing_length() {
        assert_eq!(
            read_message(&mut &b"\r\n"[..]).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn eof_mid_oversized_body_is_unexpected() {
        let header = format!("Content-Length: {}\r\n\r\n", MAX_MESSAGE + 1);
        assert_eq!(
            read_message(&mut header.as_bytes()).unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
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
        assert_eq!(
            read_message(&mut stream.as_slice()).unwrap(),
            Some(Frame::Message(message))
        );
    }
}
