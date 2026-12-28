export default function ResearchIcon({ name = "notebook", className }: { name?: string; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "ai" && <path d="M12 3v6m0 6v6M3 12h6m6 0h6M5.6 5.6l4.3 4.3m4.2 4.2 4.3 4.3M5.6 18.4l4.3-4.3m4.2-4.2 4.3-4.3" />}
    {name === "plus" && <path d="M12 6v12M6 12h12" />}
    {name === "more" && <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>}
    {name === "chevron" && <path d="m6 9 6 6 6-6" />}
    {name === "board" && <><rect x="3" y="3" width="7" height="6" rx="1" /><rect x="14" y="3" width="7" height="9" rx="1" /><rect x="3" y="12" width="7" height="9" rx="1" /><rect x="14" y="15" width="7" height="6" rx="1" /></>}
    {name === "notebook" && <g strokeWidth="2">
      <rect x="5" y="2.5" width="15" height="19" rx="3.5" />
      <path d="M3 7.5h4M3 12h4M3 16.5h4M10 8h6m-6 4h3" />
    </g>}
    {name === "select" && <path d="m4.5 3.5 15 5.5a1 1 0 0 1 0 1.9l-6.3 2.3-2.3 6.3a1 1 0 0 1-1.9 0l-5.5-15a.8.8 0 0 1 1-1Z" />}
    {name === "pan" && <path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1c-2 0-3.5-1-4.5-2.5L4 13a1.5 1.5 0 0 1 2.5-1.6L8 14" />}
    {name === "text" && <path d="M4 6V3h16v3M12 3v18M9 21h6" />}
    {name === "note" && <path d="M14 21H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7l-7 7Zm0 0v-4a3 3 0 0 1 3-3h4" />}
    {name === "image" && <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 6" /></>}
    {name === "connect" && <path d="M7 17 17 7M10 7h7v7" />}
  </svg>;
}
