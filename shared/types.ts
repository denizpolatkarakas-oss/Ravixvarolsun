export type UserRole = 'user' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
  createdAt: string;
}

export interface DiscordConnectionInfo {
  connected: boolean;
  discordUserId?: string;
  discordUsername?: string;
  discordAvatar?: string | null;
  connectedAt?: string;
  botConfigured: boolean;
  oauthConfigured: boolean;
}

export interface DiscordGuildOption {
  id: string;
  name: string;
  icon: string | null;
  botPresent: boolean;
  hasManageAccess: boolean;
  selectable: boolean;
  webhookCount: number;
  reason?: string;
}

export interface DiscordChannelOption {
  id: string;
  name: string;
  type: number;
  parentName?: string | null;
  rateLimitPerUser: number;
  canSend: boolean;
  hasWebhook: boolean;
  selectable: boolean;
  reason?: string;
  ruleMinIntervalMinutes?: number;
  ruleMaxPerHour?: number;
  ruleRestricted?: boolean;
}

export interface WebhookItem {
  id: string;
  label: string;
  discordWebhookId: string;
  maskedUrl: string;
  guildId: string;
  guildName: string;
  channelId: string;
  channelName: string;
  isActive: boolean;
  lastVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationItem {
  id: string;
  userId: string;
  name: string;
  webhookId: string | null;
  webhookLabel?: string | null;
  guildId: string;
  guildName: string;
  channelId: string;
  channelName: string;
  messageContent: string;
  intervalMinutes: number;
  isActive: boolean;
  lastSentAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  successCount: number;
  errorCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SendLogItem {
  id: string;
  automationId: string;
  automationName?: string;
  userEmail?: string;
  guildId: string;
  guildName: string;
  channelId: string;
  channelName: string;
  messagePreview: string;
  status: 'success' | 'failed' | 'rate_limited';
  discordMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface AdminUserItem {
  id: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
  createdAt: string;
  automationCount: number;
  activeAutomationCount: number;
  webhookCount: number;
  discordConnected: boolean;
  discordUsername: string | null;
}

export interface AdminAutomationItem extends AutomationItem {
  userEmail: string;
}

export interface SystemErrorItem {
  id: string;
  source: string;
  userId: string | null;
  automationId: string | null;
  message: string;
  details: string | null;
  createdAt: string;
}

export interface ChannelRuleItem {
  channelId: string;
  guildId: string;
  minIntervalMinutes: number;
  maxMessagesPerHour: number;
  isRestricted: boolean;
  updatedAt: string;
}
