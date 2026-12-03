import { UserError } from "../errors.js";

export function normalizeEmoji(input: string): string {
  const trimmed = input.trim();
  const custom = trimmed.match(/^<a?:([a-zA-Z0-9_]+):(\d+)>$/);
  if (custom?.[1] && custom[2]) return `${custom[1]}:${custom[2]}`;
  if (!trimmed || trimmed.length > 100) throw new UserError("emoji must be a unicode emoji or a custom emoji such as <:name:id>");
  return trimmed;
}

export function emojiKey(emoji: { id?: string | null; name?: string | null }): string {
  if (emoji.id && emoji.name) return `${emoji.name}:${emoji.id}`;
  if (emoji.name) return emoji.name;
  return "unknown";
}
