import { PermissionsBitField } from "discord.js";

/** Minimum permission set: read history, talk in channels and threads, react. No moderation. */
export const BOT_PERMISSION_FLAGS = [
  PermissionsBitField.Flags.ViewChannel,
  PermissionsBitField.Flags.ReadMessageHistory,
  PermissionsBitField.Flags.SendMessages,
  PermissionsBitField.Flags.SendMessagesInThreads,
  PermissionsBitField.Flags.AddReactions,
  PermissionsBitField.Flags.EmbedLinks,
  PermissionsBitField.Flags.AttachFiles,
] as const;

export const BOT_PERMISSION_NAMES = [
  "View Channel",
  "Read Message History",
  "Send Messages",
  "Send Messages in Threads",
  "Add Reactions",
  "Embed Links",
  "Attach Files",
] as const;

export function permissionBitfield(): bigint {
  return new PermissionsBitField([...BOT_PERMISSION_FLAGS]).bitfield;
}

export function inviteUrl(clientId: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    permissions: permissionBitfield().toString(),
    scope: "bot",
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}
