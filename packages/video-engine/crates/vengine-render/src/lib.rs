//! The path that draws one episode: scene registry, validation, render preparation, drawing and saving, checks before a render.
//! `vengine-cli` handles command-line options and exit codes.
pub mod check;
mod credits;
mod failure;
pub mod proof;
pub mod registry;
mod render;
pub mod schema;
pub mod validate;

pub use failure::Failure;
pub use render::{Prepared, RenderScope, draw_frame, prepare_render, render, save_stills};
