use vengine_core::Error;

#[derive(Debug)]
pub enum Failure {
    Validation(Vec<String>),
    /// The result (JSON and so on) has already been written to standard output. Only the exit code is returned
    Reported(u8),
    /// The files were written, but some sentences match poorly (exit code 3)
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
