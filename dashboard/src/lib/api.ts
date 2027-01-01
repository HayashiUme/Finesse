import i18n, { LocalizedError } from '../localization/i18n.ts'
import type { ChatArchive, ChatHistory, ChatSearchFilters, ChatSearchResult, AuditEntry, Connection, Snapshot, AuthUser, AuthChallenge, LoginResponse, ManagedUser, ReportFeed, BanFeed, BanRequest, CommandResult, ServerInfo, PluginInfo, ExtensionSummary, ExtensionPageData, HistoricalPlayer, PlayerProfile, PlayerActivityPage, PlayerActivityFilters } from '../types/types.ts'

export function normalizeConnection(value: Connection, enforceHttps = true): Connection {
  const name = value.name.trim()
  if (!name) throw new LocalizedError('errorRequired')
  let url: URL
  try { url = new URL(value.baseUrl.trim()) } catch { throw new LocalizedError('errorUrl') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new LocalizedError('errorUrlFormat')
  }
  if (enforceHttps && window.location.protocol === 'https:' && url.protocol === 'http:') {
    throw new LocalizedError('errorHttps')
  }
  return { name, baseUrl: url.toString().replace(/\/+$/, '') }
}

export function hasSecureTransport(connection: Connection): boolean {
  const secure = (url: URL) => url.protocol === 'https:' || (url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)))
  try { return secure(new URL(connection.baseUrl)) && secure(new URL(window.location.href)) }
  catch { return false }
}

async function request(connection: Connection, path: string, body?: object, post: boolean | 'PUT' | 'DELETE' = false, signal?: AbortSignal, extraHeaders: Record<string, string> = {}): Promise<string> {
  const normalized = normalizeConnection(connection)
  if ((connection.token || connection.apiKey || path.startsWith('/api/v1/auth/')) && !hasSecureTransport(normalized)) {
    throw new LocalizedError('errorSecureTransport')
  }
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = window.setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(`${normalized.baseUrl}${path}`, {
      method: typeof post === 'string' ? post : post ? 'POST' : 'GET',
      headers: { ...(connection.token ? { Authorization: `Bearer ${connection.token}` } : connection.apiKey ? { 'X-Api-Key': connection.apiKey } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) {
      let detail: { error?: string; challenge?: AuthChallenge; retryAfterSeconds?: number } = {}
      try { detail = await response.json() } catch { /* Fall back to HTTP errors for older plugins. */ }
      if (path.includes('/auth/login/')) {
        if ((response.status === 401 && ['invalidCredentials', 'captchaInvalid'].includes(detail.error ?? '')) ||
            (response.status === 429 && detail.error === 'lockedOut')) {
          throw new LoginError(detail.error!, detail.challenge, detail.retryAfterSeconds ?? 0)
        }
        if ([401, 404, 405].includes(response.status)) throw new LocalizedError('errorLoginUnavailable')
      }
      if (response.status === 401 && connection.token) window.dispatchEvent(new CustomEvent('finesse-session-expired', { detail: connection.token }))
      const key = authErrorKeys[(detail.error ?? '') as keyof typeof authErrorKeys]
      if (key) throw new LocalizedError(key)
      if (response.status === 401) throw new LocalizedError('errorUnauthorized')
      if (response.status === 403) throw new LocalizedError('errorForbidden')
      if (response.status === 404) throw new LocalizedError('errorNotFound')
      if (response.status === 409) throw new LocalizedError('errorConflict')
      throw new LocalizedError('errorHttp', { status: response.status })
    }
    return await response.text()
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Request cancelled', 'AbortError')
    if (controller.signal.aborted) throw new LocalizedError('errorTimeout')
    if (error instanceof TypeError) throw new LocalizedError('errorNetwork')
    throw error
  } finally { window.clearTimeout(timer); signal?.removeEventListener('abort', cancel) }
}

async function getJson<T>(connection: Connection, path: string, signal?: AbortSignal, extraHeaders: Record<string, string> = {}): Promise<T> {
  const response = await request(connection, path, undefined, false, signal, extraHeaders)
  try { return JSON.parse(response) as T } catch { throw new LocalizedError('errorJson') }
}

export function isSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false
  const s = value as Snapshot
  return s.status === 'online' && ['uptimeSeconds', 'onlinePlayers', 'activeGames', 'totalGames'].every(k => typeof (s as unknown as Record<string, unknown>)[k] === 'number') &&
    typeof s.pluginVersion === 'string' && Array.isArray(s.games) && Array.isArray(s.players) &&
    s.players.every(p => p && typeof p.name === 'string' && typeof p.clientId === 'number') &&
    s.games.every(g => g && typeof g.code === 'string' && typeof g.state === 'string' && Array.isArray(g.players))
}

export async function fetchSnapshot(connection: Connection, signal?: AbortSignal): Promise<Snapshot> {
  const [overview, games, players] = await Promise.all([
    getJson<Omit<Snapshot, 'games' | 'players'>>(connection, '/api/v1/overview', signal),
    getJson<Snapshot['games']>(connection, '/api/v1/games', signal),
    getJson<Snapshot['players']>(connection, '/api/v1/players', signal),
  ])
  const snapshot = { ...overview, games, players }
  if (!isSnapshot(snapshot)) throw new LocalizedError('errorSnapshot')
  return snapshot
}

export async function playerAction(connection: Connection, id: number, action: 'kick' | 'ban', reason?: string) {
  await request(connection, `/api/v1/players/${id}/${action}`, action === 'kick' ? { reason: reason ?? '' } : undefined, true)
}

export async function gameAction(connection: Connection, code: string, action: 'privacy' | 'close', isPublic?: boolean) {
  await request(connection, `/api/v1/games/${encodeURIComponent(code)}/${action}`, action === 'privacy' ? { isPublic } : undefined, true)
}

export async function fetchOverview(connection: Connection, signal?: AbortSignal) {
  const overview = await getJson<Omit<Snapshot, 'games' | 'players'>>(connection, '/api/v1/overview', signal)
  if (!isSnapshot({ ...overview, games: [], players: [] })) throw new LocalizedError('errorSnapshot')
  return overview
}

export const fetchAudit = (connection: Connection, signal?: AbortSignal) => getJson<AuditEntry[]>(connection, '/api/v1/audit', signal)
export const fetchPlayerHistory = (connection: Connection, signal?: AbortSignal) => getJson<HistoricalPlayer[]>(connection, '/api/v1/player-history', signal)
export const fetchPlayerActivities = (connection: Connection, filters: PlayerActivityFilters, offset: number, signal?: AbortSignal) => {
  const query = new URLSearchParams({ offset: String(offset), limit: '50' })
  if (filters.identity) query.set('identity', filters.identity)
  if (filters.q.trim()) query.set('q', filters.q.trim())
  if (filters.from) query.set('from', new Date(filters.from.length === 10 ? `${filters.from}T00:00:00` : filters.from).toISOString())
  if (filters.to) query.set('to', new Date(filters.to.length === 10 ? `${filters.to}T23:59:59.999` : filters.to).toISOString())
  return getJson<PlayerActivityPage>(connection, `/api/v1/player-activities?${query}`, signal)
}
export const fetchReports = (connection: Connection, signal?: AbortSignal) => getJson<ReportFeed>(connection, '/api/v1/reports', signal)


const authErrorKeys = {
  playerProfileMissing: 'playerProfileMissing',
  chatCodeInvalid: 'chatCodeInvalid', chatDateInvalid: 'chatDateInvalid', chatCursorInvalid: 'chatCursorInvalid',
  chatArchiveUnavailable: 'chatArchiveUnavailable', chatRecipientInvalid: 'chatRecipientInvalid', chatRecipientUnavailable: 'chatRecipientUnavailable',
  banInvalid: 'banInvalid', banLimit: 'banLimit', banStoreUnavailable: 'banStoreUnavailable', messageInvalid: 'messageInvalid',
  usernameInvalid: 'usernameInvalid', passwordPolicy: 'passwordPolicy', usernameTaken: 'usernameTaken',
  userLimitReached: 'userLimitReached', avatarInvalid: 'avatarInvalid', accountStoreUnavailable: 'accountStoreUnavailable',
  superAdminRequired: 'superAdminRequired', userNotFound: 'errorNotFound', sessionExpired: 'errorUnauthorized',
  kickReasonInvalid: 'kickReasonInvalid', pluginManagerUnavailable: 'pluginManagerUnavailable', pluginNotFound: 'pluginNotFound',
  pluginSelfManagementBlocked: 'pluginSelfManagementBlocked', pluginFileMissing: 'pluginFileMissing',
  pluginInstanceUnavailable: 'pluginInstanceUnavailable', pluginFileUnavailable: 'pluginFileUnavailable', pluginDeleteFailed: 'pluginDeleteFailed',
  interfaceKeyNameInvalid: 'interfaceKeyNameInvalid', interfaceKeyScopesInvalid: 'interfaceKeyScopesInvalid',
  interfaceKeyLimitReached: 'interfaceKeyLimitReached', interfaceKeyNotFound: 'errorNotFound',
  helloPageInvalid: 'helloPageInvalid', interfaceStoreUnavailable: 'interfaceStoreUnavailable',
} as const
export type InterfaceApiKey = { id: string; name: string; prefix: string; scopes: string[]; createdAt: string }
export type InterfaceSettings = { apiKeys: InterfaceApiKey[]; helloPageEnabled: boolean }
export type CreatedInterfaceApiKey = { key: InterfaceApiKey; secret: string }
export const fetchInterfaceSettings = (connection: Connection, signal?: AbortSignal) => getJson<InterfaceSettings>(connection, '/api/v1/interface', signal)
export const createInterfaceApiKey = async (connection: Connection, name: string, scopes: string[]) =>
  JSON.parse(await request(connection, '/api/v1/interface/keys', { name, scopes }, true)) as CreatedInterfaceApiKey
export const deleteInterfaceApiKey = (connection: Connection, id: string) => request(connection, `/api/v1/interface/keys/${encodeURIComponent(id)}`, undefined, 'DELETE')
export const saveHelloPage = async (connection: Connection, html: string) =>
  JSON.parse(await request(connection, '/api/v1/interface/hello', { html }, 'PUT')) as InterfaceSettings
export const deleteHelloPage = (connection: Connection) => request(connection, '/api/v1/interface/hello', undefined, 'DELETE')

export class LoginError extends Error {
  constructor(public code: string, public challenge?: AuthChallenge, public retryAfterSeconds = 0) { super(code) }
}
export async function login(connection: Connection, mode: 'admin' | 'superadmin', credentials: object): Promise<LoginResponse> {
  return JSON.parse(await request(connection, `/api/v1/auth/login/${mode}`, credentials, true))
}
export const fetchMe = (connection: Connection) => getJson<{ user: AuthUser }>(connection, '/api/v1/auth/me')
export const logout = (connection: Connection) => request(connection, '/api/v1/auth/logout', undefined, true)
export const fetchUsers = (connection: Connection) => getJson<ManagedUser[]>(connection, '/api/v1/auth/users')
export const createUser = async (connection: Connection, username: string, password: string, avatar: string | null) => {
  return JSON.parse(await request(connection, '/api/v1/auth/users', { username, password, avatar }, true)) as ManagedUser
}
export const deleteUser = (connection: Connection, id: string) => request(connection, `/api/v1/auth/users/${encodeURIComponent(id)}`, undefined, 'DELETE')
export const updateAvatar = async (connection: Connection, avatar: string | null): Promise<{ user: AuthUser }> => {
  return JSON.parse(await request(connection, '/api/v1/auth/me/avatar', { avatar }, 'PUT'))
}

export const fetchBans = (connection: Connection, signal?: AbortSignal) => getJson<BanFeed>(connection, '/api/v1/bans', signal)
export const addBan = async (connection: Connection, ban: BanRequest): Promise<CommandResult> => JSON.parse(await request(connection, '/api/v1/bans', ban, true))
export const removeBan = (connection: Connection, id: string) => request(connection, '/api/v1/bans/' + encodeURIComponent(id), undefined, 'DELETE')
export const sendMessage = async (connection: Connection, message: string, code?: string, recipientClientId?: number): Promise<CommandResult> => JSON.parse(await request(connection, code ? '/api/v1/games/' + encodeURIComponent(code) + '/message' : '/api/v1/broadcast', { message, recipientClientId }, true))
export const fetchServerInfo = (connection: Connection, signal?: AbortSignal) => getJson<ServerInfo>(connection, '/api/v1/server', signal)
export const fetchPlugins = (connection: Connection, signal?: AbortSignal) => getJson<PluginInfo[]>(connection, '/api/v1/plugins', signal)
export const setPluginEnabled = async (connection: Connection, id: string, enabled: boolean) =>
  JSON.parse(await request(connection, `/api/v1/plugins/${encodeURIComponent(id)}/${enabled ? 'enable' : 'disable'}`, {}, true)) as PluginInfo
export const deletePlugin = async (connection: Connection, id: string) =>
  JSON.parse(await request(connection, `/api/v1/plugins/${encodeURIComponent(id)}`, undefined, 'DELETE')) as PluginInfo

const extensionLanguageHeader = () => ({ 'Accept-Language': i18n.resolvedLanguage ?? i18n.language })
export const fetchExtensions = (connection: Connection, signal?: AbortSignal) => getJson<ExtensionSummary[]>(connection, '/api/v1/extensions', signal, extensionLanguageHeader())
export const fetchExtensionPage = (connection: Connection, pluginId: string, pageId: string, signal?: AbortSignal) =>
  getJson<ExtensionPageData>(connection, `/api/v1/extensions/${encodeURIComponent(pluginId)}/pages/${encodeURIComponent(pageId)}`, signal, extensionLanguageHeader())
export const runExtensionAction = (connection: Connection, pluginId: string, actionId: string, payload: object = {}) =>
  request(connection, `/api/v1/extensions/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(actionId)}`, payload, true, undefined, extensionLanguageHeader())

export const fetchPlayerProfile = (connection: Connection, identity: string, signal?: AbortSignal) =>
  getJson<PlayerProfile>(connection, `/api/v1/player-profile?${new URLSearchParams({ identity })}`, signal)

export const fetchChatArchives = (connection: Connection, signal?: AbortSignal) => getJson<ChatArchive[]>(connection, '/api/v1/chats', signal)
export const searchChats = (connection: Connection, filters: ChatSearchFilters, offset: number, signal?: AbortSignal) => {
  const query = new URLSearchParams()
  if (filters.identity) query.set('identity', filters.identity)
  if (filters.q.trim()) query.set('q', filters.q.trim())
  if (filters.player.trim()) query.set('player', filters.player.trim())
  if (filters.code) query.set('code', filters.code)
  if (filters.from) query.set('from', new Date(filters.from).toISOString())
  if (filters.to) query.set('to', new Date(filters.to).toISOString())
  query.set('offset', String(offset)); query.set('limit', '50')
  return getJson<ChatSearchResult>(connection, `/api/v1/chat-search?${query}`, signal)
}
export const fetchChatHistory = (connection: Connection, code: string, date?: string, before?: string, signal?: AbortSignal, around?: string) => {
  const query = new URLSearchParams()
  if (date) query.set('date', date)
  if (before) query.set('before', before)
  if (around) query.set('around', around)
  return getJson<ChatHistory>(connection, `/api/v1/games/${encodeURIComponent(code)}/chat?${query}`, signal)
}
