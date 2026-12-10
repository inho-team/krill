//! Editor logic shared by frontend applications.

pub mod error;
pub mod highlight;
pub mod lang;
pub mod lsp;

pub mod run;
pub mod search;
pub mod text;

pub use error::EditorError;

#[cfg(test)]
mod tests;

pub mod semantic;
