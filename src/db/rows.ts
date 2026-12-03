export type SqlValue = string | number | null;

export function num(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

export function flag(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "t" || value === "true";
}

export function bit(value: boolean): number {
  return value ? 1 : 0;
}

export function jsonString(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function jsonParse(value: unknown): unknown {
  if (typeof value !== "string" || value === "") return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function likePattern(query: string): string {
  const escaped = query.replace(/[\\!%_]/g, (ch) => `!${ch}`);
  return `%${escaped}%`;
}
