export type Player = {
  clientId: number
  name: string
  gameCode: string | null
  isHost: boolean
  inGame: boolean
  address?: string | null; friendCode?: string | null; version?: string | null; platform?: string | null; language?: string | null
}

export type Game = {
  code: string
  state: string
  playerCount: number
  maxPlayers: number
  isPublic: boolean
  hostName: string | null
  players: Player[]
  map?: string | null; mode?: string | null; name?: string | null
  gameId?: number | null; hostAddress?: string | null; hostPlatform?: string | null
  quickChatOnly?: boolean | null; impostorCount?: number | null; language?: string | null
}

export type Overview = {
  status: string
  uptimeSeconds: number
  onlinePlayers: number
  activeGames: number
  totalGames: number
  pluginVersion: string
  pluginTarget?: 'Impostor' | 'Empostor'
  process?: ProcessMetrics
}

export type ProcessMetrics = {
  processId: number; cpuPercent?: number | null; workingSetBytes: number
  physicalMemoryBytes?: number | null; memoryPercent?: number | null; processorCount: number; sampledAt: string
}
export type PlayerReport = {
  time: string; gameCode: string; reporterName: string; reporterFriendCode?: string | null
  reportedName?: string | null; reportedFriendCode?: string | null; reason: string; outcome: string; reporterAddress?: string | null; reportedAddress?: string | null
}
export type ReportFeed = { available: boolean; persistenceAvailable: boolean; reports: PlayerReport[] }

export type Snapshot = Overview & { games: Game[]; players: Player[] }

export type Connection = { name: string; baseUrl: string; apiKey?: string; token?: string }

export type SavedServer = Connection & { id: string }
export type ServerRegistry = { version: 1; servers: SavedServer[]; activeServerId: string | null }
export type WorkspaceView = 'dashboard' | 'players' | 'games' | 'moderation' | 'messages' | 'plugins' | 'audit' | 'interface' | 'extensions'
export type AppView = WorkspaceView | 'settings' | 'servers' | 'login' | 'account'

export type AuditEntry = { timestamp: string; action: string; target: string; success: boolean; detail: string; reason?: string | null; administrator?: string | null; location?: string | null; players?: { name?: string | null; friendCode?: string | null; address?: string | null }[] | null }
export type HistoricalPlayer = { identity: string; name: string; friendCode?: string | null; address?: string | null; version?: string | null; platform?: string | null; language?: string | null; firstSeenAt: string; lastConnectedAt: string; connections: number; addresses?: string[]; names?: string[]; rooms?: string[] }
export type PlayerProfile = { player: HistoricalPlayer; management: AuditEntry[]; reports: PlayerReport[] }
export type PlayerActivity = { timestamp: string; eventType: string; clientId: number; name: string; friendCode?: string | null; address?: string | null; version?: string | null; platform?: string | null; language?: string | null; gameCode?: string | null; connectionId: string; identity: string }
export type PlayerActivityPage = { entries: PlayerActivity[]; total: number; offset: number; limit: number }
export type PlayerActivityFilters = { q: string; from: string; to: string; identity?: string }
export type PanelLogin = { ip: string; location: string | null; timestamp: string }

export type AuthUser = { id: string; username: string; role: 'superadmin' | 'admin'; avatar: string | null }
export type AuthSession = { token: string; expiresAt: string; user: AuthUser }
export type AuthChallenge = { id: string; prompt: string }
export type LoginResponse = { session: AuthSession; login: PanelLogin }
export type ManagedUser = Pick<AuthUser, 'id' | 'username' | 'avatar'>

export type BanEntry = { id: string; kind: 'ip' | 'friendCode'; value: string; reason: string; createdAt: string; expiresAt: string | null }
export type BanFeed = { available: boolean; entries: BanEntry[] }
export type BanRequest = { kind: 'ip' | 'friendCode'; value: string; reason: string; durationMinutes: number | null }
export type CommandResult = { delivered: number; skipped: number; failed: number }
export type ServerInfo = { runtime: string; operatingSystem: string; architecture: string; processId: number; processorCount: number; serverVersion: string | null; apiAssemblyVersion: string }
export type PluginInfo = { id: string; name: string; author: string; version: string; enabled: boolean; filePresent: boolean | null; fileName: string | null; canManage: boolean }
export type ExtensionSummary = { id: string; name: string; version: string; description: string; pages: ExtensionPage[]; actions: ExtensionAction[] }
export type ExtensionPage = { id: string; title: string; description?: string | null; handler: string; sections: ExtensionSection[] }
export type ExtensionFormField = { key: string; label: string; type: 'text' | 'url' | 'checkbox'; required: boolean; maxLength?: number | null; placeholder?: string | null }
export type ExtensionSection = { type: 'stats' | 'table' | 'json' | 'form'; title: string; dataPath?: string | null; columns?: string[] | null; fields?: ExtensionFormField[] | null; actionId?: string | null }
export type ExtensionAction = { id: string; label: string; handler: string; mutating: boolean; confirm?: string | null }
export type ExtensionPageData = { pluginId: string; pageId: string; data: unknown }

export type ChatMessage = {
  id: string; timestamp: string; code: string; sessionId: string
  source: 'player' | 'panel'; senderClientId: number | null; senderName: string; message: string
  senderFriendCode?: string | null; senderAddress?: string | null
  audience: 'room' | 'private' | 'host'; recipientClientId: number | null; recipientName: string | null
}
export type ChatHistory = { code: string; date: string; dates: string[]; messages: ChatMessage[]; hasMore: boolean }
export type ChatArchive = { code: string; dates: string[] }
export type ChatSearchResult = { messages: ChatMessage[]; total: number; offset: number; limit: number }
export type ChatSearchFilters = { q: string; player: string; code: string; from: string; to: string; identity?: string }
