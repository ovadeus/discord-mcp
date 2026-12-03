# discord-mcp

An open-source [Model Context Protocol](https://modelcontextprotocol.io) server that lets an assistant work across every Discord server a bot has been invited to. One Discord application joins any number of servers (a class server per course, a lab server, a club server). The process keeps a gateway connection open, stores messages locally, and exposes tools to read, search, reply, react, and report on participation.

The assistant does not receive Discord access by itself. It talks to this server over MCP. This server talks to Discord only as the bot you invited.

## Privacy

The bot sees only servers where someone with Manage Server invited it. It requests no Direct Messages intent, it drops DM channels if one is ever delivered, and it cannot read your private messages or servers it has not joined. Message text is stored in your database so it can be searched later. Kicking the bot stops new collection. History already stored stays until you call `purge_guild_data` or delete the database file.

Do not invite the bot to a server whose members have not been told that a bot is archiving messages.

## What you need

- Node.js 22.13 or newer (the server uses the built-in SQLite driver)
- A Discord application with a bot token
- The Message Content and Server Members privileged intents turned on
- For remote assistants: a long random `MCP_AUTH_TOKEN` and HTTPS in front of the port if it is reachable beyond localhost

## Discord developer portal

1. Open [discord.com/developers/applications](https://discord.com/developers/applications) and create an application.
2. Open **Bot** and click **Reset Token**. Put that value in `DISCORD_BOT_TOKEN`. You cannot view the token again.
3. On the same Bot page, turn on **Privileged Gateway Intents**:
   - **Message Content Intent** — without it, Discord delivers empty message text and search is useless.
   - **Server Members Intent** — required for member lists, display names, and rankings that include people who have not spoken.
4. Copy the **Application ID**. That is `DISCORD_CLIENT_ID`.

The gateway also uses these non-privileged intents, which do not have a portal toggle: **Guilds**, **Guild Messages**, and **Guild Message Reactions**. If Discord closes the connection with code `4013` or `4014`, a privileged intent above is still off.

Bots in 100 or more servers must be verified by Discord before the privileged intents keep working. A handful of class servers does not need verification.

## Permissions and the invite link

The bot asks only for:

| Permission | Why |
| --- | --- |
| View Channel | See channels it should read |
| Read Message History | Backfill and fetch messages |
| Send Messages | `send_message` |
| Send Messages in Threads | Reply inside threads |
| Add Reactions | `add_reaction` |
| Embed Links | Links in replies preview |
| Attach Files | File links the assistant includes |

It does not request Kick, Ban, Manage Messages, or Administrator.

Generate a link after `DISCORD_CLIENT_ID` is set:

```bash
npm install
npm run invite
```

Open that URL once per server. You need Manage Server on each one. Repeat for every class or community server. The running server also exposes `get_invite_url`.

## Configure

```bash
cp .env.example .env
```

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DISCORD_BOT_TOKEN` | yes, unless mock | | Bot token |
| `DISCORD_CLIENT_ID` | for `npm run invite` before login | bot user id once connected | Application id |
| `MCP_AUTH_TOKEN` | yes when `MCP_TRANSPORT=http` | | Bearer token, 16+ characters |
| `MCP_TRANSPORT` | | `stdio` | `stdio` or `http` |
| `DATABASE_URL` | | `file:./data/discord-mcp.db` | SQLite file or `postgres://…` |
| `HOST` | | `127.0.0.1` | HTTP bind address. Docker uses `0.0.0.0` |
| `PORT` | | `8787` | HTTP port |
| `AUTO_REPLY_ENABLED` | | `false` | Master switch. Off means no auto-post |
| `BACKFILL_ON_JOIN` | | `true` | Download history when a server is joined |
| `BACKFILL_MAX_MESSAGES_PER_CHANNEL` | | `1000` | Cap per channel |
| `BACKFILL_MAX_MESSAGES_PER_THREAD` | | `200` | Cap per thread |
| `BACKFILL_MAX_THREADS_PER_CHANNEL` | | `25` | Threads fetched per parent |
| `BACKFILL_MAX_REACTION_FETCHES_PER_CHANNEL` | | `50` | Extra calls to learn who reacted |
| `BACKFILL_DELAY_MS` | | `350` | Pause between channels |
| `MAX_SENDS_PER_10S` | | `5` | Per-channel send cap |
| `LOG_LEVEL` | | `info` | `debug`, `info`, `warn`, `error`. Logs go to stderr and never include message text |
| `MCP_CORS_ORIGIN` | | unset | Optional browser origin |
| `EXPORT_DIR` | | beside the SQLite file | Where `saveAs` writes |
| `MOCK_DISCORD` | | `false` | Fake servers for tests. Never use it for real |

Placeholder values from `.env.example` are rejected on startup.

## Run

Local HTTP (remote MCP clients, and the mode that keeps listening after you close the assistant):

```bash
npm install
npm run build
npm run start:http
```

The log line `http listening` shows the endpoint, normally `http://127.0.0.1:8787/mcp`. `GET /healthz` (and `GET /health`) returns `{"ok":true}` and does not require the bearer token.

Stdio (the assistant starts the process itself):

```bash
npm run build
npm run start:stdio
```

### The gateway has to stay up

Message collection happens only while this process is connected to Discord. There is one gateway session per bot token. Do not run two copies with the same token.

- Use **HTTP + Docker or systemd** when the bot should keep recording after the assistant disconnects.
- Use **stdio** when a local client launches the process. Collection stops when that client exits.

Docker Compose binds the data volume and restarts the process:

```bash
cp .env.example .env
# edit DISCORD_BOT_TOKEN and MCP_AUTH_TOKEN
docker compose up -d --build
```

Postgres is optional and off unless you ask for it:

```bash
docker compose --profile postgres up -d
```

Then set `DATABASE_URL=postgres://discord:discord@postgres:5432/discord` and recreate `discord-mcp`. The default database is a SQLite file in the `discord-mcp-data` volume at `/data/discord-mcp.db`.

### Coolify

Create a service from the GitHub repository and use the Dockerfile build pack. Leave auto-replies off: do not set `AUTO_REPLY_ENABLED`, or set it to `false`. The image default is `false`.

| Setting | Value |
| --- | --- |
| Build | Dockerfile in the repository root |
| Port | `8787` (container listens on `8787`; map the public port to it) |
| Volume | Mount persistent storage at `/data` so the SQLite file survives redeploys |
| Health check | `GET /healthz` (also `GET /health`). No authentication. HTTP 200 means the process is up |
| `DISCORD_BOT_TOKEN` | Required. Bot token from the Discord developer portal |
| `MCP_AUTH_TOKEN` | Required. Long random string, at least 16 characters. Clients send it as `Authorization: Bearer …` |
| `DATABASE_URL` | Optional. Leave unset to use SQLite at `file:/data/discord-mcp.db`. Set `postgres://…` only if you attach Postgres |
| `MCP_TRANSPORT` | Optional. The image sets `http` |
| `AUTO_REPLY_ENABLED` | Optional. Leave unset. The default is `false`, and the bot will not auto-post |

The Dockerfile already sets `HOST=0.0.0.0`, `PORT=8787`, and `MCP_TRANSPORT=http`. After the first successful deploy, invite the bot with `get_invite_url` or `npm run invite`.

A sample systemd unit is in `deploy/discord-mcp.service`. Put the built app in `/opt/discord-mcp`, point `EnvironmentFile` at a `.env` with `MCP_TRANSPORT=http`, and enable the unit.

Put a reverse proxy with TLS in front of port 8787 before exposing it. The bearer token is the only authentication on `/mcp`. Send it as:

```http
Authorization: Bearer <MCP_AUTH_TOKEN>
```

Plain HTTP on a shared network leaks that token.

### Connect an MCP client

Remote (Streamable HTTP, stateless JSON responses):

```json
{
  "mcpServers": {
    "discord": {
      "type": "http",
      "url": "http://127.0.0.1:8787/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_AUTH_TOKEN"
      }
    }
  }
}
```

Some clients call the transport `streamable-http` or `url` instead of `http`. The endpoint and the `Authorization` header are what matter.

Local stdio:

```json
{
  "mcpServers": {
    "discord": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"],
      "env": {
        "MCP_TRANSPORT": "stdio",
        "DISCORD_BOT_TOKEN": "YOUR_BOT_TOKEN",
        "DATABASE_URL": "file:/absolute/path/to/data/discord-mcp.db"
      }
    }
  }
}
```

## Tools

| Tool | What it does |
| --- | --- |
| `list_guilds` | Servers the bot has joined |
| `list_channels` | Channels in one server |
| `list_threads` | Active and archived public threads |
| `list_members` | Members the bot can see. `after` pages by user id |
| `get_recent_messages` | Recent stored messages for a channel or server. A channel includes its threads |
| `search_messages` | Substring search of stored message text |
| `get_activity_since` | Counts and messages since a timestamp you choose |
| `get_thread` | One thread plus its messages, oldest first |
| `send_message` | Post as the bot. Audited. `@everyone` does not ping unless `allowEveryone` is true |
| `reply_to_message` | Reply to one message. `channelId` is optional when the message is already stored |
| `add_reaction` | React with a unicode emoji or `<:name:id>` |
| `list_auto_reply_rules` | Rules for one server or all of them |
| `upsert_auto_reply_rule` | Create or update a rule. Disabled and dry-run unless you say otherwise |
| `delete_auto_reply_rule` | Remove a rule. Does not unsend old replies |
| `get_audit_log` | Sends, replies, reactions, dry-runs, and suppressed auto-replies |
| `participation_report` | Markdown rankings for a server, optional channel and date range |
| `export_participation_report` | The same report as `json`, `csv`, or `markdown`. `saveAs` writes a file name under the export directory |
| `backfill_history` | Pull history now. `force` refetches channels already stored |
| `get_invite_url` | Invite link and the permission list |
| `get_status` | Gateway, database counts, and whether auto-reply is armed |
| `purge_guild_data` | Delete one server's local rows. Requires `confirm: true`. Does not kick the bot |

`get_activity_since` is not Discord's unread badge. Bots do not have a per-user read cursor. Pass the time of your last check. The window elsewhere is half-open: `from` is included and `to` is excluded. Times are ISO-8601 or unix time (seconds if the number is below 10 billion, otherwise milliseconds).

## Auto-reply

Auto-reply is off. Three gates all have to be open before the bot posts by itself:

1. `AUTO_REPLY_ENABLED=true` on the process.
2. The rule has `enabled: true` and `dryRun: false`.
3. The first time you save that live state, the tool call includes `confirmLive: true`.

Until then a matching rule either does nothing (disabled) or writes an audit row and does not post (dry-run, or suppressed because the environment switch is off). Dry-run of a webhook rule does not call the webhook. New rules are created disabled, dry-run, ignoring other bots, with a 60 second cooldown per channel.

Triggers:

- `keyword` — substring match. Separate alternatives with `|`. `wholeWord` requires a word boundary. Case-insensitive unless `caseSensitive` is true.
- `mention` — pattern `bot` (or empty) matches a mention of this bot. Any other pattern is a user id or role id, comma-separated.
- `regex` — limited to 200 characters and rejected when it looks like a nested-quantifier pattern.

A rule with a `channelId` also matches threads under that channel. Templates can use `{{author}}`, `{{author_id}}`, `{{content}}`, `{{channel_id}}`, `{{channel_name}}`, `{{guild_id}}`, and `{{message_id}}`. `@everyone` and `@here` in an automatic reply are neutralized so they do not mass-ping. At most three rules fire on one message.

Webhook mode POSTs JSON `{ guildId, channelId, messageId, authorId, authorName, content, ruleId }` and uses a JSON `content` (or `response` or `text`) field, or a plain-text body, as the reply. The URL must be `https`, must not embed credentials, and must not resolve to a loopback, private, or link-local address. The operator who sets the URL is responsible for what that endpoint does.

Automatic replies run on new messages only. Backfill and edits do not trigger them. The bot never replies to itself.

Manual `send_message`, `reply_to_message`, and `add_reaction` are separate. They post when the tool is called, and each one is audited.

## Participation reports

For each member, over the server or one channel and an optional time window:

- messages (replies included)
- replies (a subset of messages)
- threads started
- reactions given
- reactions received
- active days (UTC dates with at least one non-deleted message)

Score = `messages×1 + replies×0.5 + threadsStarted×2 + reactionsGiven×0.3 + reactionsReceived×0.2 + activeDays×0.5`.

The reply term is a bonus. A reply already counts as a message. Deleted messages and removed reactions are left out. Bots are left out unless `includeBots` is true. People with no activity are left out unless `includeInactive` is true.

Stars compare members whose score is above zero:

| Stars | Percentile |
| --- | --- |
| 5 | 80 or higher |
| 4 | 60 or higher |
| 3 | 40 or higher |
| 2 | 20 or higher |
| 1 | below 20 |

A score of zero is unrated. With only two active people, one lands at the top of the scale and the other at the bottom. A full class spreads the stars out. Ties share a rank and the midpoint of their percentile span. This is a record of who showed up in channels the bot can read. It is not a grade.

CSV cells that start with `=`, `+`, `-`, or `@` are prefixed so a spreadsheet does not treat a username as a formula. JSON is the full report object. Markdown is the same summary `participation_report` returns.

## Backfill

On startup, and again when the bot joins a server, visible text, announcement, voice, and stage channels are paged backward until Discord runs out of history or the per-channel cap is hit. Threads under those channels, plus forum and media channels, are listed and capped separately. Missing View Channel or Read Message History is recorded on that channel and the rest of the server continues. Call `backfill_history` to retry, with `force: true` to ignore the "already fetched" mark.

Historical messages are stored. They do not auto-reply.

## Development

```bash
npm install
npm test
npm run typecheck
npm run build
npm run verify
```

`npm test` covers the score and star math, rule matching, the live/dry-run/suppressed decision, webhook blocking, SQL aggregates (deletes, threads, channel filters, the half-open window), backfill against an in-memory Discord stand-in, and a Streamable HTTP client that lists every tool. `npm run verify` boots the HTTP server with `MOCK_DISCORD=1` and prints the tool list. Node may warn that its built-in SQLite module is experimental. That driver is the one this server uses on purpose, so there is no native SQLite addon to compile.

## Limitations

- Only servers the bot has joined, and only channels its roles can see.
- No direct messages, no voice audio, no slash-command UI. The assistant acts through MCP tools.
- Message content, attachments, stickers, and polls: only text, reply links, and reactions are stored. Attachment files are not downloaded.
- `get_activity_since` is "since this timestamp," not Discord's unread count.
- Backfill is capped and can miss reactors when Discord rate-limits the extra lookups. Reactions that arrive while the gateway is connected are recorded as they happen.
- Member lists for servers over 2,000 members are a page of up to 1,000, not a guaranteed full roster. Rankings still include anyone who left a stored message.
- SQLite search is case-insensitive for ASCII. Postgres uses `ILIKE`.
- One process, one bot token. A second replica fights for the gateway.
- Auto-reply webhooks are blocked from obvious private addresses. A hostname that changes DNS answers after the check is the operator's risk.
- The HTTP listener trusts the bearer token. It does not implement OAuth. Terminate TLS at a proxy.
- Privileged intents for a bot in 100+ servers require Discord verification.
- `purge_guild_data` deletes local rows only. It does not delete messages the bot already posted and it does not leave the server.
