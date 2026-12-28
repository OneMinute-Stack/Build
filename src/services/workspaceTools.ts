export const workspaceTools = {
  explorer: { title: "Explorer", description: "Files and folders" },
  search: { title: "Search", description: "Search the codebase" },
  sourceControl: { title: "Source Control", description: "Git changes and version management" },
  research: { title: "Research", description: "Research any topic" },
  designs: { title: "Design & Prototype", description: "Design interfaces" },
  devices: { title: "Devices", description: "Manage virtual/physical devices" },
  browser: { title: "Browser", description: "Browse the web" },
  settings: { title: "Settings", description: "Workspace preferences" },
  profile: { title: "Profile", description: "Plan usage, connected accounts and project tokens" },
};
export type WorkspaceTool = keyof typeof workspaceTools;

export const defaultOrder = ["explorer", "search", "sourceControl", "research", "designs", "devices", "browser"] as const;
export type SidebarTool = typeof defaultOrder[number];
