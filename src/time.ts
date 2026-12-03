import { UserError } from "./errors.js";

const DAY_MS = 86_400_000;

/** Accepts ISO-8601 strings, unix milliseconds, or unix seconds (values below 1e10). */
export function parseTime(value: string | number | null | undefined): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new UserError("Invalid timestamp");
    return value < 10_000_000_000 ? Math.round(value * 1000) : Math.round(value);
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new UserError(`Invalid time: ${value}`);
  return ms;
}

export function formatUtc(ms: number | null): string {
  if (ms === null) return "open";
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

export function utcDay(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

export function clampLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new UserError("limit must be a positive integer");
  }
  return Math.min(value, max);
}
