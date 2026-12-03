export class SendLimiter {
  private readonly stamps = new Map<string, number[]>();

  constructor(
    private readonly maxPerWindow: number,
    private readonly windowMs = 10_000,
  ) {}

  allow(channelId: string, now = Date.now()): boolean {
    const recent = (this.stamps.get(channelId) ?? []).filter((stamp) => now - stamp < this.windowMs);
    if (recent.length >= this.maxPerWindow) {
      this.stamps.set(channelId, recent);
      return false;
    }
    recent.push(now);
    this.stamps.set(channelId, recent);
    return true;
  }
}
