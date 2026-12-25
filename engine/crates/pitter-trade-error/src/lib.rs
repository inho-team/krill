//! 엔진 공통 오류. 다른 crate를 쓰지 않는다.

use std::fmt;

/// 엔진의 어느 층에서나 올릴 수 있는 오류.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TradeError {
    /// 받은 값을 엔진 형식으로 읽을 수 없다. 무엇을 읽으려 했고 무엇을 받았는지 담는다.
    Invalid { what: &'static str, got: String },
    /// 명령이나 요청의 쓰임이 틀렸다.
    Usage(String),
}

impl TradeError {
    pub fn invalid(what: &'static str, got: impl Into<String>) -> Self {
        Self::Invalid {
            what,
            got: got.into(),
        }
    }
}

impl fmt::Display for TradeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid { what, got } => write!(f, "{what}을(를) 읽을 수 없다: {got:?}"),
            Self::Usage(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for TradeError {}

pub type Result<T> = std::result::Result<T, TradeError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 읽지_못한_값을_오류에_담는다() {
        let e = TradeError::invalid("간격", "7m");
        assert_eq!(e.to_string(), "간격을(를) 읽을 수 없다: \"7m\"");
    }
}
