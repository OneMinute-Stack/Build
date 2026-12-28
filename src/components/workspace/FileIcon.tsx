import { memo } from "react";
import { DefaultFileIcon, getIconForFile } from "@react-symbols/icons/utils";
import { TypeScript, Vue } from "@react-symbols/icons/files";

const additionalExtensions = { vue: Vue, mts: TypeScript, cts: TypeScript };

export default memo(function FileIcon({ name }: { name: string }) {
  const icon = getIconForFile({ fileName: name, autoAssign: true, editFileExtensionData: additionalExtensions, "aria-hidden": true, focusable: false });
  if (icon.type !== DefaultFileIcon) return icon;
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
    <path d="M5 2h6l4 4v12H5zM11 2v5h4M7.5 10h5M7.5 12.5h5M7.5 15h3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
});
