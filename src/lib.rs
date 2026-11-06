//! The browser client a game's pages load, [`CLIENT_JS`], for the servers that build it in and
//! serve it at `/_jamfox/client.js`: `jamfox serve` and the game server. Built in, so that the
//! client a page runs is the one the server it plays through speaks.

/// The script, `client.js`, byte for byte.
pub const CLIENT_JS: &str = include_str!("../client.js");
