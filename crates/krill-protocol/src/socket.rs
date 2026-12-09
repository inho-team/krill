//! Path limits for filesystem Unix sockets.

use std::fmt;
use std::path::Path;

/// A filesystem socket path exceeds the platform's byte limit.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SocketPathTooLong {
    /// Encoded byte length of the socket path.
    pub bytes: usize,
    /// Maximum byte length excluding the terminating NUL.
    pub limit: usize,
}

impl fmt::Display for SocketPathTooLong {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "Unix 소켓 경로가 {}바이트로 최대 {}바이트를 넘습니다. 더 짧은 KRILL_HOME을 지정하세요.",
            self.bytes, self.limit
        )
    }
}

impl std::error::Error for SocketPathTooLong {}

/// Checks the encoded length of a filesystem socket path on Unix.
///
/// # Errors
///
/// Returns an error if the path exceeds the Unix socket address limit.
pub fn validate_path(
    #[cfg_attr(
        not(unix),
        expect(
            unused_variables,
            reason = "Only Unix socket addresses limit the path length"
        )
    )]
    path: &Path,
) -> Result<(), SocketPathTooLong> {
    #[cfg(unix)]
    {
        use std::mem::{offset_of, size_of};
        use std::os::unix::ffi::OsStrExt;

        // Reserve the terminating NUL required by filesystem socket addresses.
        let limit = size_of::<libc::sockaddr_un>() - offset_of!(libc::sockaddr_un, sun_path) - 1;
        let bytes = path.as_os_str().as_bytes().len();
        if bytes > limit {
            return Err(SocketPathTooLong { bytes, limit });
        }
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::net::SocketAddr;
    use std::path::Path;

    use super::{SocketPathTooLong, validate_path};

    #[test]
    fn validates_the_unix_socket_byte_limit() {
        let limit = match validate_path(Path::new(&"x".repeat(256))) {
            Err(error) => error.limit,
            Ok(()) => unreachable!("a 256-byte filesystem socket path must be rejected"),
        };
        let fits = "a".repeat(limit);
        let too_long = format!("{}한", "a".repeat(limit - 2));
        assert_eq!(validate_path(Path::new(&fits)), Ok(()));
        assert!(SocketAddr::from_pathname(&fits).is_ok());
        assert_eq!(
            validate_path(Path::new(&too_long)),
            Err(SocketPathTooLong {
                bytes: limit + 1,
                limit
            })
        );
        assert!(SocketAddr::from_pathname(&too_long).is_err());
    }
}
