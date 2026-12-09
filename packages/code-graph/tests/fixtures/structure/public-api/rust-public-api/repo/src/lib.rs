pub mod store;
mod helpers;
pub use helpers::slugify;

pub fn version() -> &'static str {
    "0.1.0"
}
