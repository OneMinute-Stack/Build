type Icon = "refresh" | "clear" | "collapse" | "replace" | "close";
export default function SearchIcon({ icon }: { icon: Icon }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icon === "refresh" && <path d="M20 5v6h-6M20 11a8 8 0 1 0-1 7" />}
    {icon === "clear" && <path d="m4 4 6 6m0-6-6 6m10-4h6M4 15h16M4 20h16" />}
    {icon === "collapse" && <><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M7 21h12a2 2 0 0 0 2-2V7M7 10h6" /></>}
    {icon === "replace" && <><path d="M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4" /></>}
    {icon === "close" && <path d="m6 6 12 12M6 18 18 6" />}
  </svg>;
}
