use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentProfile { Coding, Research, Design }

impl AgentProfile {
    pub fn parse(value: &str, provider: &str) -> Result<Self, String> {
        match (value, provider) {
            ("coding", _) => Ok(Self::Coding),
            ("research", "codex" | "claude") => Ok(Self::Research),
            ("design", "codex" | "claude") => Ok(Self::Design),
            _ => Err("Unsupported agent profile.".into()),
        }
    }
    pub fn is_assistant(self) -> bool { self != Self::Coding }
    pub fn source(self) -> Option<&'static str> {
        match self {
            Self::Coding => None,
            Self::Research => Some(crate::research_agent::SOURCE),
            Self::Design => Some(crate::design_agent::SOURCE),
        }
    }
    pub fn matches(self, thread: &Value) -> bool {
        match self.source() {
            Some(source) => thread["threadSource"] == source,
            None => ![Self::Research, Self::Design].iter().any(|profile| profile.matches(thread)),
        }
    }
    pub fn require_thread(self, thread: &Value) -> Result<(), String> {
        if self.matches(thread) { Ok(()) } else { Err("Open this conversation in its original chat.".into()) }
    }
    pub fn valid_mode(self, mode: Option<&str>) -> bool {
        match self {
            Self::Coding => matches!(mode, Some("agent" | "plan" | "read-only" | "verify" | "full")),
            Self::Research => matches!(mode, Some("research" | "implement")),
            Self::Design => mode == Some("design"),
        }
    }
    pub fn allowed_tool(self, name: &str, active: bool) -> bool {
        match self {
            Self::Research => crate::research_agent::allowed_tool(name, active),
            Self::Design => crate::design_agent::allowed_tool(name, active),
            Self::Coding => false,
        }
    }
}
