use vengine_core::Error;

#[derive(Debug)]
pub enum Failure {
    Validation(Vec<String>),
    /// 결과(JSON 등)를 이미 표준 출력에 썼다. 종료 코드만 낸다
    Reported(u8),
    /// 파일은 썼지만 일치도가 낮은 문장이 있다(종료 코드 3)
    LowConfidence(Vec<String>),
    Other(String),
}

impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        match e {
            Error::Validation(v) => Failure::Validation(v),
            e => Failure::Other(e.to_string()),
        }
    }
}
