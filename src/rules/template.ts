const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
export const DISCORD_MESSAGE_LIMIT = 2000;

export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_full, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return "";
    return vars[key] ?? "";
  });
}

/** Stops an automated reply from mass-pinging a server. The characters still read as the words. */
export function sanitizeOutgoing(content: string): string {
  return content
    .replace(/@everyone/gi, "@\u200beveryone")
    .replace(/@here/gi, "@\u200bhere")
    .slice(0, DISCORD_MESSAGE_LIMIT);
}
