//! 회차 하나를 그리는 길: 장면 등록표, 검증, 렌더 준비, 그리기·저장, 렌더 전 검사.
//! 명령 줄 옵션과 종료 코드는 `vengine-cli`가 맡는다.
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
