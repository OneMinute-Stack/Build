// No same-origin, networking, popups, forms, navigation or application bridge.
export function creativeSandboxDocument(script: string, nonce: string) {
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body,#creative{width:100%;height:100%;margin:0;overflow:hidden}body{font:12px system-ui;color:#8992a4}#creative{position:relative}canvas{display:block}</style></head><body><div id="creative"></div><script nonce="${nonce}">${script.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
}
