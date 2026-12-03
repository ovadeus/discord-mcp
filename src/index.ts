#!/usr/bin/env node
import { main } from "./app.js";
import { errorMessage } from "./errors.js";

main().catch((err) => {
  process.stderr.write(`discord-mcp failed to start: ${errorMessage(err)}\n`);
  process.exit(1);
});
