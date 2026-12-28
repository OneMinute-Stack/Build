export default function CardSignature({ shortcut }: { shortcut: string }) {
  const modifier = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
  return (
    <span className="card-signature" aria-hidden="true">
      <kbd>{modifier}{shortcut === "G" ? "⇧" : ""}{shortcut}</kbd>
    </span>
  );
}
