import type { Config } from "./config.js";
import type { DiscordApi } from "./discord/api.js";
import type { Store } from "./db/store.js";
import type { Logger } from "./logger.js";
import type { SendLimiter } from "./mcp/rate-limit.js";

export interface AppContext {
  config: Config;
  log: Logger;
  store: Store;
  discord: DiscordApi;
  startedAt: number;
  limiter: SendLimiter;
}
