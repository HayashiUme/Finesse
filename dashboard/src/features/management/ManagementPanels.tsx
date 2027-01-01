import { Presence, Toast } from '../../components/Motion.tsx'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Ban, History as HistoryIcon, Info, Megaphone, MessageSquare, Plus, Search, Send, ShieldCheck, Trash2 } from 'lucide-react'
import { addBan, fetchBans, fetchChatArchives, fetchServerInfo, removeBan, searchChats, sendMessage } from '../../lib/api.ts'
import { errorMessage } from '../../localization/i18n.ts'
import { Modal } from '../connections/ConnectionUI.tsx'
import ReportsPanel from '../reports/ReportsPanel.tsx'
import type { BanRequest, ChatMessage, ChatSearchFilters, Connection, Game, HistoricalPlayer, Player } from '../../types/types.ts'
import ChatPanel from '../chat/ChatPanel.tsx'
import './management.css'

export function BanEditor({ connection, initial, onSaved }: { connection: Connection; initial?: Pick<BanRequest, 'kind' | 'value'>; onSaved: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [kind, setKind] = useState<BanRequest['kind']>(initial?.kind ?? 'ip')
  const [value, setValue] = useState(initial?.value ?? '')
  const [duration, setDuration] = useState('1440')
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState<unknown>(null)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    setPending(true); setError(null)
    try {
      const result = await addBan(connection, { kind, value: value.trim(), reason, durationMinutes: duration ? Number(duration) : null })
      await Promise.all([client.invalidateQueries({ queryKey: ['bans', connection] }), client.invalidateQueries({ queryKey: ['audit', connection] })])
      if (result.failed) setPartial(true)
      else onSaved()
    } catch (failure) { setError(failure) }
    finally { setPending(false) }
  }
  return <form className="management-form" onSubmit={event => void submit(event)}>
    <p className="modal-copy">{t('serverBanNote')}</p>
    <fieldset disabled={pending || partial}>
      <label>{t('banType')}<select value={kind} onChange={event => setKind(event.target.value as BanRequest['kind'])}><option value="ip">{t('ipAddress')}</option><option value="friendCode">{t('friendCode')}</option></select></label>
      <label>{t(kind === 'ip' ? 'ipAddress' : 'friendCode')}<input required maxLength={64} value={value} onChange={event => setValue(event.target.value)} placeholder={kind === 'ip' ? '203.0.113.10' : 'player#1234'} /></label>
      <label>{t('banDuration')}<input type="number" min={1} max={525600} value={duration} onChange={event => setDuration(event.target.value)} placeholder={t('permanentBan')} /><small>{t('banDurationHelp')}</small></label>
      <label>{t('banReason')}<input maxLength={200} value={reason} onChange={event => setReason(event.target.value)} /></label>
    </fieldset>
    {error != null && <div className="setup-error" role="alert">{errorMessage(error)}</div>}
    {partial ? <><p className="report-warning" role="status">{t('banPartial')}</p><button type="button" className="secondary-btn" onClick={onSaved}>{t('close')}</button></> : <div className="modal-actions"><button className="danger-btn" disabled={pending || !value.trim()}><Ban size={14} />{t(pending ? 'saving' : 'addServerBan')}</button></div>}
  </form>
}

export function ModerationPanel({ connection }: { connection: Connection }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const query = useQuery({ queryKey: ['bans', connection], queryFn: ({ signal }) => fetchBans(connection, signal), refetchInterval: 1000, retry: false })
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const entries = query.data?.entries.filter(entry => (entry.value + ' ' + entry.reason).toLowerCase().includes(search.toLowerCase())) ?? []
  async function unban(id: string, value: string) {
    if (pending || !window.confirm(t('confirmUnban', { value }))) return
    setPending(true); setError(null)
    try { await removeBan(connection, id); await Promise.all([query.refetch(), client.invalidateQueries({ queryKey: ['audit', connection] })]) }
    catch (failure) { setError(failure) }
    finally { setPending(false) }
  }
  return <div className="management-stack"><section className="dashboard-panel bans-panel">
    <div className="dashboard-panel-head"><div><h2><ShieldCheck size={18} />{t('serverBans')}</h2></div><button className="primary-btn" disabled={!query.data?.available || query.isError} onClick={() => setEditor(true)}><Plus size={15} />{t('addServerBan')}</button></div>
    <div className="management-search"><label className="search-box"><Search size={15} /><input aria-label={t('searchBans')} placeholder={t('searchBans')} value={search} onChange={event => setSearch(event.target.value)} /></label></div>
    {(error != null || query.isError) && <div className="setup-error" role="alert">{errorMessage(error ?? query.error)}</div>}
    {query.data && !query.data.available && <p className="report-warning">{t('banStoreUnavailable')}</p>}
    {!query.isError && <><div className="table-wrap"><table><thead><tr><th>{t('banType')}</th><th>{t('target')}</th><th>{t('banReason')}</th><th>{t('banCreated')}</th><th>{t('banExpires')}</th><th>{t('actions')}</th></tr></thead><tbody>{entries.map(entry => <tr key={entry.id}><td>{t(entry.kind === 'ip' ? 'ipAddress' : 'friendCode')}</td><td><b>{entry.value}</b></td><td>{entry.reason || '—'}</td><td>{new Date(entry.createdAt).toLocaleString(i18n.resolvedLanguage)}</td><td>{entry.expiresAt ? new Date(entry.expiresAt).toLocaleString(i18n.resolvedLanguage) : t('permanentBan')}</td><td><button className="secondary-btn" disabled={pending || !query.data?.available} onClick={() => void unban(entry.id, entry.value)}><Trash2 size={14} />{t('unban')}</button></td></tr>)}</tbody></table></div>
    {!entries.length && <div className="dashboard-empty"><Ban size={20} />{t(query.isPending ? 'loadingBans' : search ? 'noMatchingBans' : 'noBans')}</div>}</>}
  </section><ReportsPanel connection={connection} />
    <Presence>{editor && <Modal title={t('addServerBan')} onClose={() => setEditor(false)}><BanEditor connection={connection} onSaved={() => setEditor(false)} /></Modal>}</Presence>
  </div>
}

export function MessageComposer({ connection, code }: { connection: Connection; code?: string }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending || !message.trim() || (!code && !window.confirm(t('confirmBroadcast')))) return
    setPending(true)
    try {
      const result = await sendMessage(connection, message.trim(), code)
      setNotice({ text: t('messageResult', result), error: result.failed > 0 || result.skipped > 0 || result.delivered === 0 })
      if (result.delivered > 0) setMessage('')
      await Promise.all([client.invalidateQueries({ queryKey: ['audit', connection] }), client.invalidateQueries({ queryKey: ['chat', connection] })])
    } catch (failure) { setNotice({ text: errorMessage(failure), error: true }) }
    finally { setPending(false) }
  }
  return <form className="management-form message-composer" onSubmit={event => void submit(event)}>
    <label>{t('messageContent')}<textarea required maxLength={250} rows={4} value={message} disabled={pending} onChange={event => setMessage(event.target.value.replace(/[\r\n\t]/g, ' '))} placeholder={t('messagePlaceholder')} /></label>
    <div className="composer-footer"><small>{message.length} / 250</small><button className="primary-btn" disabled={pending || !message.trim()}><Send size={14} />{t(pending ? 'sendingMessage' : code ? 'sendRoomMessage' : 'broadcastMessage')}</button></div>
    <Presence>{notice && <Toast notificationKey={notice} onDismiss={() => setNotice(null)} role={notice.error ? 'alert' : 'status'}>{notice.text}</Toast>}</Presence>
  </form>
}

export function MessagesPanel({ connection, games, onFindPlayer }: { connection: Connection; games: Game[]; onFindPlayer?: (query: string) => void }) {
  const { t, i18n } = useTranslation()
  const [code, setCode] = useState('')
  const [view, setView] = useState<'send' | 'search'>('send')
  const [filters, setFilters] = useState<ChatSearchFilters>({ q: '', player: '', code: '', from: '', to: '' })
  const [applied, setApplied] = useState<ChatSearchFilters | null>(null)
  const [offset, setOffset] = useState(0)
  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(null)
  const archives = useQuery({ queryKey: ['chat-archives', connection], queryFn: ({ signal }) => fetchChatArchives(connection, signal), refetchInterval: 5000, retry: false })
  const codes = [...new Set([...games.map(game => game.code), ...(archives.data ?? []).map(archive => archive.code), ...(code ? [code] : [])])].sort()
  const search = useQuery({ queryKey: ['chat-search', connection, applied, offset], queryFn: ({ signal }) => searchChats(connection, applied!, offset, signal), enabled: applied !== null, retry: false })
  function submitSearch(event: React.FormEvent) {
    event.preventDefault()
    setOffset(0)
    setSelectedMessage(null)
    setApplied({ ...filters })
  }
  return <section className="dashboard-panel messages-panel"><div className="dashboard-panel-head"><h2><Megaphone size={18} />{t('navMessages')}</h2></div><div className="management-body">
    <div className="message-tabs" role="tablist" aria-label={t('navMessages')}>
      <button type="button" role="tab" aria-selected={view === 'send'} className={view === 'send' ? 'active' : ''} onClick={() => { setView('send'); setSelectedMessage(null) }}><Send size={14} />{t('messageSendTab')}</button>
      <button type="button" role="tab" aria-selected={view === 'search'} className={view === 'search' ? 'active' : ''} onClick={() => { setView('search'); setSelectedMessage(null) }}><Search size={14} />{t('chatSearchTab')}</button>
    </div>
    {archives.isError && <p className="setup-error" role="alert">{errorMessage(archives.error)}</p>}
    {view === 'send' ? <>
      <label className="message-destination">{t('messageDestination')}<select value={code} onChange={event => setCode(event.target.value)}><option value="">{t('allRooms')}</option>{codes.map(room => { const game = games.find(game => game.code === room); return <option key={room} value={room}>{room} · {game ? game.hostName ?? t('unknown') : t('roomOffline')}</option> })}</select></label>
      {code ? <ChatPanel key={code} connection={connection} code={code} game={games.find(game => game.code === code)} onFindPlayer={onFindPlayer} /> : <MessageComposer connection={connection} />}
    </> : selectedMessage ? <div className="chat-search-context">
      <button type="button" className="secondary-btn chat-search-back" onClick={() => setSelectedMessage(null)}><HistoryIcon size={14} />{t('chatSearchBack')}</button>
      <ChatPanel key={`${selectedMessage.code}-${selectedMessage.id}`} connection={connection} code={selectedMessage.code} game={games.find(game => game.code === selectedMessage.code)} initialDate={selectedMessage.timestamp.slice(0, 10)} initialMessageId={selectedMessage.id} onFindPlayer={onFindPlayer} />
    </div> : <>
      <form className="chat-search-form" onSubmit={submitSearch}>
        <label>{t('chatSearchText')}<input value={filters.q} maxLength={200} onChange={event => setFilters({ ...filters, q: event.target.value })} /></label>
        <label>{t('chatSearchPlayer')}<input value={filters.player} maxLength={100} onChange={event => setFilters({ ...filters, player: event.target.value })} /></label>
        <label>{t('chatSearchRoom')}<select value={filters.code} onChange={event => setFilters({ ...filters, code: event.target.value })}><option value="">{t('allRooms')}</option>{codes.map(room => <option key={room} value={room}>{room}</option>)}</select></label>
        <label>{t('chatSearchFrom')}<input type="datetime-local" value={filters.from} onChange={event => setFilters({ ...filters, from: event.target.value })} /></label>
        <label>{t('chatSearchTo')}<input type="datetime-local" value={filters.to} onChange={event => setFilters({ ...filters, to: event.target.value })} /></label>
        <button className="primary-btn" disabled={search.isFetching}><Search size={14} />{t(search.isFetching ? 'chatSearching' : 'chatSearchButton')}</button>
      </form>
      {search.isError && <p className="setup-error" role="alert">{errorMessage(search.error)}</p>}
      {search.data && <>
        <p className="chat-search-count">{t('chatSearchCount', { count: search.data.total })}</p>
        {search.data.messages.length ? <div className="chat-search-results">{search.data.messages.map(entry => <div className="chat-search-result-row" key={`${entry.code}-${entry.id}`}><button type="button" className="chat-search-result" onClick={() => setSelectedMessage(entry)}>
          <span className="chat-search-result-head"><b>{entry.senderName || t('unknown')}</b><span>{entry.code}</span><time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString(i18n.resolvedLanguage)}</time></span>
          {entry.audience !== 'room' && <small>{t(entry.audience === 'host' ? 'chatToHost' : 'chatPrivate')} · {entry.recipientName || `#${entry.recipientClientId ?? '?'}`}</small>}
          <span className="chat-search-result-message">{entry.message}</span>
        </button>{entry.source === 'player' && onFindPlayer && <button type="button" className="secondary-btn" onClick={() => onFindPlayer(entry.senderFriendCode || entry.senderAddress || entry.senderName)}>{t('locatePlayer')}</button>}</div>)}</div> : <div className="chat-empty"><MessageSquare size={24} />{t('chatSearchEmpty')}</div>}
        <div className="chat-search-pagination"><button type="button" className="secondary-btn" disabled={offset === 0 || search.isFetching} onClick={() => setOffset(Math.max(0, offset - 50))}>{t('chatSearchPrevious')}</button><span>{offset + 1}–{Math.min(offset + search.data.messages.length, search.data.total)} / {search.data.total}</span><button type="button" className="secondary-btn" disabled={offset + 50 >= search.data.total || search.isFetching} onClick={() => setOffset(offset + 50)}>{t('chatSearchNext')}</button></div>
      </>}
    </>}
  </div></section>
}

export function ServerInfoPanel({ connection }: { connection: Connection }) {
  const { t } = useTranslation()
  const query = useQuery({ queryKey: ['server-info', connection], queryFn: ({ signal }) => fetchServerInfo(connection, signal), retry: false })
  const data = query.data
  return <section className="dashboard-panel system-panel"><div className="dashboard-panel-head"><div><h2><Info size={18} />{t('navSystem')}</h2></div></div>{query.isError ? <p className="setup-error" role="alert">{errorMessage(query.error)}</p> : !data ? <div className="dashboard-empty">{t('loadingServerInfo')}</div> : <dl className="system-grid">{[
    [t('serverBuild'), data.serverVersion], [t('runtime'), data.runtime], [t('operatingSystem'), data.operatingSystem],
    [t('architecture'), data.architecture], [t('processId'), data.processId], [t('logicalProcessors'), data.processorCount],
    [t('apiAssembly'), data.apiAssemblyVersion],
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? t('unknown')}</dd></div>)}</dl>}</section>
}

export function PlayerDetails({ player, connection, history }: {
  player: Pick<Player, 'name' | 'address' | 'friendCode' | 'version' | 'platform' | 'language'>
  connection: Connection
  history?: HistoricalPlayer
}) {
  const { t, i18n } = useTranslation()
  const [ban, setBan] = useState(false)
  const details = [
    [t('player'), player.name], [t('ipAddress'), player.address],
    ...(player.friendCode?.trim() ? [[t('friendCode'), player.friendCode]] : []),
    [t('clientVersion'), player.version], [t('clientPlatform'), player.platform], [t('clientLanguage'), player.language],
    ...(history ? [
      [t('playerFirstSeen'), new Date(history.firstSeenAt).toLocaleString(i18n.resolvedLanguage)],
      [t('playerLastConnected'), new Date(history.lastConnectedAt).toLocaleString(i18n.resolvedLanguage)],
      [t('playerConnections'), new Intl.NumberFormat(i18n.resolvedLanguage).format(history.connections)],
    ] : []),
  ]
  return <><dl className="system-grid player-details">{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || t('unknown')}</dd></div>)}</dl><p className="modal-copy">{t('friendCodeNote')}</p>{(player.address || player.friendCode) && <button className="danger-btn" onClick={() => setBan(!ban)}><Ban size={14} />{t('addServerBan')}</button>}{ban && <BanEditor connection={connection} initial={{ kind: player.address ? 'ip' : 'friendCode', value: player.address ?? player.friendCode ?? '' }} onSaved={() => setBan(false)} />}</>
}
