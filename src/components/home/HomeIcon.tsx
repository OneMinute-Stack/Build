export type HomeIconName = "folder" | "files" | "plus" | "templates" | "branch" | "history";

export default function HomeIcon({ icon }: { icon: HomeIconName }) {
  return (
      <svg data-icon={icon} viewBox="0 0 28 28" fill="none" aria-hidden="true">
        {icon === "folder" && (
          <path
            d="M3 21V8a3 3 0 0 1 3-3h5l3 3h7a3 3 0 0 1 3 3v2M6 23h15l5-10H9a3 3 0 0 0-2.7 1.7L3 21a3 3 0 0 0 3 2Z"
            stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
          />
        )}
        {icon === "files" && (
          <path d="M16 3H10a3 3 0 0 0-3 3v15a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3V12a3 3 0 0 0-.9-2.1l-6-6A3 3 0 0 0 16 3ZM16 3v6a2 2 0 0 0 2 2h6M3 7v15a5 5 0 0 0 5 5h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {icon === "plus" && (
          <path d="M14 7v14M7 14h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        )}
        {icon === "templates" && (
          <path d="M3 10V8a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v2H3Zm0 3h8v11H7a4 4 0 0 1-4-4v-7Zm11 0h11v7a4 4 0 0 1-4 4h-7V13Z" fill="currentColor" />
        )}
        {icon === "branch" && (
          <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="7" cy="22" r="3" />
            <circle cx="21" cy="6" r="3" />
            <path d="M7 4v15m3 3A11 11 0 0 0 21 11V9" />
          </g>
        )}
        {icon === "history" && (
          <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 10a10 10 0 1 1 0 8M4 4v6h6M14 8v6l4 2" />
          </g>
        )}
      </svg>
  );
}
