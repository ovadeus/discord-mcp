export interface GuildSummary {
  id: string;
  name: string;
  icon: string | null;
  ownerId: string | null;
  memberCount: number | null;
  joinedAt: number | null;
}

export interface ChannelSummary {
  id: string;
  guildId: string;
  name: string;
  type: string;
  parentId: string | null;
  topic: string | null;
  position: number | null;
}

export interface ThreadSummary {
  id: string;
  guildId: string;
  parentId: string;
  name: string;
  ownerId: string | null;
  createdAt: number | null;
  archived: boolean;
  messageCount: number | null;
}

export interface MemberSummary {
  guildId: string;
  userId: string;
  username: string;
  displayName: string | null;
  bot: boolean;
  joinedAt: number | null;
  leftAt?: number | null;
}

export interface Identity {
  userId: string;
  username: string;
  displayName: string | null;
  bot: boolean;
}

export interface InboundMessage {
  id: string;
  guildId: string;
  channelId: string;
  parentChannelId: string | null;
  channelName: string | null;
  authorId: string;
  authorUsername: string;
  authorBot: boolean;
  webhookId: string | null;
  content: string;
  createdAt: number;
  editedAt?: number | null;
  replyToId: string | null;
  mentionUserIds: string[];
  mentionRoleIds: string[];
  isThreadStarter: boolean;
  /** Present on history fetches. Live events persist reactions separately. */
  reactions?: Array<{ emoji: string; userId: string }>;
  /** Total reaction count when individual users were not fetched yet. */
  reactionCount?: number;
}

export interface StoredMessage {
  id: string;
  guildId: string;
  channelId: string;
  parentChannelId: string | null;
  authorId: string;
  authorUsername: string | null;
  authorBot: boolean;
  content: string;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  replyToId: string | null;
  isThreadStarter: boolean;
  webhookId: string | null;
}

export type TriggerType = "keyword" | "mention" | "regex";
export type ResponseMode = "template" | "webhook";

export interface AutoReplyRule {
  id: string;
  guildId: string;
  channelId: string | null;
  name: string;
  enabled: boolean;
  dryRun: boolean;
  triggerType: TriggerType;
  pattern: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  responseMode: ResponseMode;
  responseTemplate: string | null;
  webhookUrl: string | null;
  cooldownSeconds: number;
  ignoreBots: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RuleInput {
  id?: string;
  guildId: string;
  channelId?: string | null;
  name: string;
  enabled?: boolean;
  dryRun?: boolean;
  triggerType: TriggerType;
  pattern: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  responseMode: ResponseMode;
  responseTemplate?: string | null;
  webhookUrl?: string | null;
  cooldownSeconds?: number;
  ignoreBots?: boolean;
  /** Required to store a rule that is enabled and not a dry run. */
  confirmLive?: boolean;
}

export interface AuditEntry {
  id: number;
  createdAt: number;
  guildId: string | null;
  channelId: string | null;
  messageId: string | null;
  sentMessageId: string | null;
  action: string;
  ruleId: string | null;
  actor: string;
  dryRun: boolean;
  success: boolean;
  request: unknown;
  result: unknown;
  error: string | null;
}

export interface NewAudit {
  createdAt?: number;
  guildId: string | null;
  channelId: string | null;
  messageId: string | null;
  sentMessageId: string | null;
  action: string;
  ruleId: string | null;
  actor: string;
  dryRun: boolean;
  success: boolean;
  request?: unknown;
  result?: unknown;
  error?: string | null;
}

export interface MemberActivity {
  userId: string;
  username: string;
  displayName: string | null;
  bot: boolean;
  messages: number;
  replies: number;
  threadsStarted: number;
  reactionsGiven: number;
  reactionsReceived: number;
  activeDays: number;
}

export interface ActivityParts {
  messages: Array<{ userId: string; messages: number; replies: number; activeDays: number }>;
  threads: Array<{ userId: string; threadsStarted: number }>;
  reactionsGiven: Array<{ userId: string; reactionsGiven: number }>;
  reactionsReceived: Array<{ userId: string; reactionsReceived: number }>;
}

export interface ActivityFilter {
  guildId: string;
  channelId: string | null;
  from: number | null;
  to: number | null;
}

export interface RankedMember extends MemberActivity {
  rank: number;
  score: number;
  percentile: number;
  stars: number;
}

export interface ParticipationReport {
  guildId: string;
  guildName: string | null;
  channelId: string | null;
  channelName: string | null;
  from: number | null;
  to: number | null;
  generatedAt: number;
  includeBots: boolean;
  includeInactive: boolean;
  memberCount: number;
  activeMemberCount: number;
  totals: {
    messages: number;
    replies: number;
    threadsStarted: number;
    reactionsGiven: number;
    reactionsReceived: number;
  };
  rankings: RankedMember[];
  scoring: {
    formula: string;
    starBands: string;
    activeDays: string;
    window: string;
  };
}

export interface MessageQuery {
  guildId?: string | null;
  channelId?: string | null;
  authorId?: string | null;
  includeDeleted?: boolean;
  after?: number | null;
  before?: number | null;
  limit: number;
  order: "asc" | "desc";
}

export interface ChannelSyncState {
  channelId: string;
  guildId: string;
  backfilledAt: number | null;
  messageCount: number;
  truncated: boolean;
  lastError: string | null;
}
