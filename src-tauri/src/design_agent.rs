use serde_json::{json, Value};

pub const SOURCE: &str = "oneminute-design-v1";
pub const PROMPT: &str = include_str!("design_advisor.txt");
pub const INSTRUCTIONS: &str = include_str!("design_runtime.txt");
const RESEARCH_ONLY: [&str; 2] = ["research_create_board", crate::research_agent::START_CODING];

pub fn tools() -> Value {
    let mut tools = crate::research_agent::tools();
    tools.as_array_mut().unwrap().retain(|tool| !RESEARCH_ONLY.iter().any(|name| tool["name"] == *name));
    let design: Value = serde_json::from_str(include_str!("../../src/services/designAI/tools.json")).expect("Design tool schema must be valid");
    tools.as_array_mut().unwrap().extend(design.as_array().unwrap().iter().cloned());
    tools
}

pub fn allowed_tool(name: &str, active: bool) -> bool {
    (!RESEARCH_ONLY.contains(&name) && crate::research_agent::allowed_tool(name, active))
        || matches!(name, "design_get_direction_context" | "design_read_canvas" | "design_inspect_screen" | "design_sample_colors")
        || (active && matches!(name, "design_choose_3d_asset" | "design_ensure_direction_board" | "design_present_directions" | "design_create_screen" | "design_edit_layers" | "design_import_font"))
}

pub fn missing_context(path: Option<&std::path::Path>, fresh: bool) -> Result<Value, String> {
    crate::research_agent::missing_policy_context(path, fresh,
        json!({"build_design_advisor":{"kind":"application","value":PROMPT},"build_design_runtime":{"kind":"application","value":INSTRUCTIONS}}),
        "build_design_advisor", &["build_design_runtime"])
}
