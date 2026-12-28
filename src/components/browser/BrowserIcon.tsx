export default function BrowserIcon({ name = "globe" }: { name?: "globe" | "back" | "forward" | "reload" | "search" | "plus" | "trash" }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "globe" && <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>}
    {name === "back" && <path d="m10 6-6 6 6 6M4 12h16" />}
    {name === "forward" && <path d="m14 6 6 6-6 6M20 12H4" />}
    {name === "reload" && <><path d="M20 4v6h-6" /><path d="M20 10a8 8 0 1 0-.5 6M20 4v6" /></>}
    {name === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>}
    {name === "trash" && <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" />}
    {name === "plus" && <path d="M12 5v14M5 12h14" />}
  </svg>;
}
