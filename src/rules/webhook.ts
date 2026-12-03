const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain", "metadata.google.internal"]);

export function isPrivateOrLocalAddress(address: string): boolean {
  let ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip.startsWith("::ffff:")) ip = ip.slice("::ffff:".length);
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return true;
  if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
  const match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const parts = [match[1], match[2], match[3], match[4]].map((part) => Number(part));
  if (parts.some((part) => part > 255)) return false;
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateWebhookUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Webhook URL is not a valid URL";
  }
  if (url.protocol !== "https:") return "Webhook URL must use https";
  if (url.username || url.password) return "Webhook URL must not include credentials";
  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".localhost")) {
    return "Webhook host is not allowed";
  }
  if (isPrivateOrLocalAddress(host)) return "Webhook host is not allowed";
  return null;
}

export function parseWebhookBody(body: string, contentType: string): string | null {
  const type = contentType.toLowerCase();
  if (type.includes("application/json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body) as unknown;
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const text = record.content ?? record.response ?? record.text;
    if (typeof text !== "string") return null;
    const trimmed = text.trim();
    return trimmed ? trimmed.slice(0, 2000) : null;
  }
  const trimmed = body.trim();
  return trimmed ? trimmed.slice(0, 2000) : null;
}

export async function fetchWebhookResponse(options: {
  url: string;
  payload: unknown;
  fetchFn?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
}): Promise<string | null> {
  const problem = validateWebhookUrl(options.url);
  if (problem) throw new Error(problem);
  const url = new URL(options.url);
  const lookup = options.lookup ?? defaultLookup;
  const addresses = await lookup(url.hostname);
  if (addresses.length === 0) throw new Error("Webhook host did not resolve");
  if (addresses.some((address) => isPrivateOrLocalAddress(address))) {
    throw new Error("Webhook host resolved to a blocked address");
  }
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8_000;
  const response = await fetchFn(options.url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/plain" },
    body: JSON.stringify(options.payload),
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Webhook returned HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 20_000) throw new Error("Webhook response is too large");
  return parseWebhookBody(body, response.headers.get("content-type") ?? "");
}

async function defaultLookup(hostname: string): Promise<string[]> {
  if (isIpLiteral(hostname)) return [hostname];
  const dns = await import("node:dns/promises");
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((result) => result.address);
}

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}
