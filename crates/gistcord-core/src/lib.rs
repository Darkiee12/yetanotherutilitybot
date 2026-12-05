#![cfg_attr(
    not(test),
    deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

pub mod blame;
pub mod codec;
pub mod constants;
pub mod delta;
pub mod domain;
pub mod dto;
pub mod error;
pub mod render;
pub mod wasm;
