//! What a report can contain. The server checks the same rules again.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Startup,
    Session,
    Webview,
    Interface,
    Update,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Role {
    App,
    AgentWorker,
}

/// The last step that a start reached.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Launch,
    /// The native window exists.
    Window,
    /// The page was loaded into it.
    Page,
    /// The interface answered.
    Ready,
}
impl Phase {
    const ALL: [Phase; 4] = [Phase::Launch, Phase::Window, Phase::Page, Phase::Ready];
    pub fn name(self) -> &'static str {
        ["launch", "window", "page", "ready"][self as usize]
    }
    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|phase| phase.name() == name)
    }
}
impl From<u8> for Phase {
    fn from(value: u8) -> Self {
        Self::ALL[(value as usize).min(3)]
    }
}

#[derive(Default)]
pub struct Details {
    pub code: Option<String>,
    pub location: Option<String>,
    /// Only texts written in Build's own code or its libraries.
    pub message: Option<&'static str>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub id: String,
    pub kind: Kind,
    #[serde(rename = "type")]
    pub cause: String,
    pub at: i64,
    pub version: String,
    pub role: Role,
    pub phase: Phase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

impl Event {
    pub fn new(kind: Kind, cause: &str, details: Details, role: Role, phase: Phase) -> Option<Self> {
        Some(Self {
            id: crate::installation_auth::random_id().ok()?,
            kind,
            cause: cause.to_owned(),
            at: chrono::Utc::now().timestamp_millis(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
            role,
            phase,
            code: details.code,
            location: details.location,
            message: details.message.filter(|text| is_fixed_text(text)).map(str::to_owned),
        })
    }
    pub fn identity(&self) -> String {
        format!("{:?} {} {}", self.kind, self.cause, self.location.as_deref().unwrap_or_default())
    }
}

fn long_number(text: &str) -> bool {
    text.as_bytes().windows(4).any(|part| part.iter().all(u8::is_ascii_digit))
}

/// An identifier such as `TypeError`.
pub fn is_name(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text.as_bytes()[0].is_ascii_alphabetic()
        && text.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        && !long_number(text)
}

fn is_fixed_text(text: &str) -> bool {
    (1..=200).contains(&text.len())
        && text.bytes().all(|c| matches!(c, b' '..=b'~') && !matches!(c, b'\\' | b'/' | b'@'))
        && !long_number(text)
}

/// `file:line` or `file:line:column`, where the file is not an absolute path.
pub fn is_location(text: &str) -> bool {
    let mut parts = text.split(':');
    let file = parts.next().unwrap_or_default();
    let numbers: Vec<_> = parts.collect();
    (1..=150).contains(&file.len())
        && !file.starts_with(['.', '/'])
        && !file.contains("..")
        && file.bytes().all(|c| c.is_ascii_alphanumeric() || b"_@+./-".contains(&c))
        && (1..=2).contains(&numbers.len())
        && numbers.iter().all(|n| (1..=9).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit()))
}

/// Compilers store the paths of the computer that built the app. Keep the part inside the package.
pub fn source_location(file: &str, line: u32) -> Option<String> {
    let file = file.replace('\\', "/");
    let inside = if let Some((_, rest)) = file.split_once("/registry/src/") {
        rest.split_once('/')?.1 // the registry's own folder
    } else if let Some(rest) = file.strip_prefix("/rustc/") {
        rest.split_once('/')?.1 // the compiler's version
    } else if file.starts_with("src/") {
        &file
    } else {
        file.rsplit('/').next()?
    };
    Some(format!("{inside}:{line}")).filter(|location| is_location(location))
}

/// A Windows error such as `0x80070002`, which explains most failed starts there.
pub fn error_code(text: &str) -> Option<String> {
    text.match_indices("0x").find_map(|(at, _)| {
        let rest = &text.as_bytes()[at + 2..];
        let digits = rest.iter().take_while(|c| c.is_ascii_hexdigit()).count();
        (digits == 8).then(|| format!("0x{}", text[at + 2..at + 10].to_ascii_uppercase()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_positions_never_include_the_build_computer() {
        for (file, expected) in [
            ("/Users/someone/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/tauri-2.13.0/src/app.rs", "tauri-2.13.0/src/app.rs:7"),
            (r"C:\Users\someone\.cargo\registry\src\index.crates.io-1949cf8c6b5b557f\wry-0.58.2\src\webview2\mod.rs", "wry-0.58.2/src/webview2/mod.rs:7"),
            ("/rustc/0123abcd/library/core/src/option.rs", "library/core/src/option.rs:7"),
            ("src/agents.rs", "src/agents.rs:7"),
            (r"src\agents.rs", "src/agents.rs:7"),
            ("/Users/someone/private project/src/lib.rs", "lib.rs:7"),
        ] {
            assert_eq!(source_location(file, 7).as_deref(), Some(expected));
        }
        assert_eq!(source_location("/Users/someone/private file.rs", 7), None);
    }

    #[test]
    fn values_from_the_page_are_identifiers_and_positions() {
        assert!(is_name("TypeError") && is_name("webview_missing"));
        for name in ["", "could not open", "user_84123", "1st", "naïve", &"x".repeat(65)] {
            assert!(!is_name(name), "{name}");
        }
        assert!(is_location("index-Ab12_x.js:1:34567") && is_location("src/lib.rs:12"));
        for location in ["/Users/someone/a.js:1:2", "C:/a.js:1:2", "../a.js:1", "a.js", "a.js:1:2:3", "a.js:x", "a b.js:1", ".env:1"] {
            assert!(!is_location(location), "{location}");
        }
    }

    #[test]
    fn only_harmless_fixed_texts_and_system_codes_are_kept() {
        let text = |message| Event::new(Kind::Session, "panic", Details { message: Some(message), ..Details::default() }, Role::App, Phase::Ready).unwrap().message;
        assert_eq!(text("test bridge").as_deref(), Some("test bridge"));
        for message in ["open /Users/someone", "a@b.c", "port 12345", ""] {
            assert_eq!(text(message), None);
        }
        assert_eq!(error_code("WindowsError(HRESULT(0x8007139f), \"text\")").as_deref(), Some("0x8007139F"));
        assert_eq!(error_code("0x12 at 0x00007ff612345678"), None);
    }

    #[test]
    fn matches_the_agreed_format() {
        let mut event = Event::new(Kind::Startup, "webview", Details::default(), Role::AgentWorker, Phase::Window).unwrap();
        event.id = "id".into();
        event.at = 1;
        event.version = "0.1.2".into();
        assert_eq!(serde_json::to_value(&event).unwrap(), serde_json::json!({
            "id": "id", "kind": "startup", "type": "webview", "at": 1, "version": "0.1.2", "role": "agent-worker", "phase": "window"
        }));
    }
}
