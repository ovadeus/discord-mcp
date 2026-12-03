import { BOT_PERMISSION_NAMES, inviteUrl } from "../src/discord/permissions.ts";

const clientId = process.env.DISCORD_CLIENT_ID?.trim();
if (!clientId) {
  process.stderr.write("Set DISCORD_CLIENT_ID to the application id from the Discord developer portal.\n");
  process.exit(1);
}

process.stdout.write(`${inviteUrl(clientId)}\n`);
process.stderr.write(`Permissions: ${BOT_PERMISSION_NAMES.join(", ")}\n`);
process.stderr.write("Enable the Message Content and Server Members intents before inviting the bot.\n");
