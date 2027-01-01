import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Clock3, Flag, History, LoaderCircle, MessageSquare, Search, ShieldCheck, UserRound } from 'lucide-react'
import { MotionContent, TabBar } from '../../components/Motion.tsx'
import { fetchPlayerActivities, fetchPlayerProfile, searchChats } from '../../lib/api.ts'
import { errorMessage, type TranslationKey } from '../../localization/i18n.ts'
import type { ChatMessage, Connection, HistoricalPlayer, Player, PlayerActivityFilters } from '../../types/types.ts'
import ChatPanel from '../chat/ChatPanel.tsx'
import './players.css'

type ProfilePlayer = Pick<Player, 'name' | 'address' | 'friendCode' | 'version' | 'platform' | 'language'>
type Tab = 'profile' | 'timeline' | 'chats' | 'management'
const tabs = [
  ['profile', 'playerProfileBasic', UserRound], ['timeline', 'playerProfileTimeline', History],
  ['chats', 'playerProfileChats', MessageSquare], ['management', 'playerProfileManagement', ShieldCheck],
] as const
const events: Record<string, Extract<TranslationKey, `playerEvent${string}`>> = {
  connected: 'playerEventConnected', joined: 'playerEventJoined', left: 'playerEventLeft', chat: 'playerEventChat',
  taskCompleted: 'playerEventTaskCompleted', ventEntered: 'playerEventVentEntered', ventExited: 'playerEventVentExited',
  meetingStarted: 'playerEventMeetingStarted', voted: 'playerEventVoted', murdered: 'playerEventMurdered', reported: 'playerEventReported',
}
const actions: Record<string, Extract<TranslationKey, `action${string}`>> = { kick: 'actionKick', ban: 'actionBan', serverBan: 'actionServerBan', unban: 'actionUnban', message: 'actionMessage' }
const reportReasons: Record<string, 'reportInappropriateName' | 'reportInappropriateChat' | 'reportCheating' | 'reportHarassment'> = { InappropriateName: 'reportInappropriateName', InappropriateChat: 'reportInappropriateChat', Cheating_Hacking: 'reportCheating', Harassment_Misconduct: 'reportHarassment' }

export default function PlayerProfile({ player, connection, history, children }: { player: ProfilePlayer; connection: Connection; history?: HistoricalPlayer; children?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const [tab, setTab] = useState<Tab>('profile')
  const [managementOffset, setManagementOffset] = useState(0)
  const identity = history?.identity ?? (player.friendCode?.trim() ? `friend:${player.friendCode.trim().toLowerCase()}` : player.address ? `ip:${player.address}` : '')
  const query = useQuery({ queryKey: ['player-profile', connection, identity], queryFn: ({ signal }) => fetchPlayerProfile(connection, identity, signal), enabled: Boolean(identity), refetchInterval: 5000, retry: false })
  const archived = query.data?.player ?? history
  const details = archived ?? player
  const date = (value: string) => new Date(value).toLocaleString(i18n.resolvedLanguage)
  const fields = [
    [t('player'), details.name], [t('ipAddress'), details.address],
    ...(details.friendCode?.trim() ? [[t('friendCode'), details.friendCode]] : []),
    [t('clientVersion'), details.version], [t('clientPlatform'), details.platform], [t('clientLanguage'), details.language],
    ...(archived ? [[t('playerFirstSeen'), date(archived.firstSeenAt)], [t('playerLastConnected'), date(archived.lastConnectedAt)]] : []),
  ]
  return <div className="player-profile">
    <header className="player-profile-header"><div className="player-profile-avatar"><UserRound size={27} /></div><div><h3>{details.name}</h3><span>{details.friendCode || details.address || t('unknown')}</span></div>{archived && <div className="player-profile-connections"><b>{new Intl.NumberFormat(i18n.resolvedLanguage).format(archived.connections)}</b><span>{t('playerConnections')}</span></div>}</header>
    <TabBar className="segmented player-profile-tabs" selectionKey={tab} role="tablist" aria-label={t('playerProfile')}>
      {tabs.map(([id, label, Icon]) => <button key={id} id={`profile-tab-${id}`} type="button" role="tab" tabIndex={tab === id ? 0 : -1} aria-selected={tab === id} aria-controls="player-profile-content" className={tab === id ? 'selected' : ''} onClick={() => setTab(id)}><Icon size={14} />{t(label)}</button>)}
    </TabBar>
    {query.isError && <p className="setup-error" role="alert">{errorMessage(query.error)}</p>}
    <MotionContent motionKey={tab} id="player-profile-content" role="tabpanel" aria-labelledby={`profile-tab-${tab}`}>
      {tab === 'profile' && <>
        <dl className="system-grid player-details">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || t('unknown')}</dd></div>)}</dl>
        {query.isPending && identity && <div className="profile-loading" role="status"><LoaderCircle className="spin" size={16} />{t('playerProfileLoading')}</div>}
        {archived && <div className="player-profile-history">
          <ProfileValues title={t('playerProfileNames')} values={archived.names ?? []} />
          <ProfileValues title={t('playerProfileAddresses')} values={archived.addresses ?? []} />
          <ProfileValues title={t('playerProfileRooms')} values={archived.rooms ?? []} />
        </div>}
        {children}
      </>}
      {tab === 'timeline' && <ActivityTimeline key={identity} connection={connection} identity={identity} />}
      {tab === 'chats' && <ProfileChats key={identity} connection={connection} identity={identity} />}
      {tab === 'management' && <>
        {query.isPending && <div className="profile-loading" role="status"><LoaderCircle className="spin" size={16} />{t('playerProfileLoading')}</div>}
        {query.data && <div className="profile-management">
          <h4><ShieldCheck size={16} />{t('playerProfileManagement')}</h4>
          {query.data.management.length ? <ol className="player-timeline">{query.data.management.slice(managementOffset, managementOffset + 50).map((entry, index) => <li key={`${entry.timestamp}-${index}`}><span className={`timeline-dot ${entry.success ? '' : 'failed'}`} /><div className="timeline-entry"><div className="timeline-entry-head"><b>{actions[entry.action] ? t(actions[entry.action]) : entry.action}</b><span className={entry.success ? 'profile-success' : 'profile-failure'}>{t(entry.success ? 'success' : 'failure')}</span><time dateTime={entry.timestamp}>{date(entry.timestamp)}</time></div><p>{t('target')}: {entry.target}</p>{entry.reason && <p>{t('playerProfileReason')}: {entry.reason}</p>}{entry.administrator && <p className="timeline-detail">{t('playerProfileAdministrator')}: {entry.administrator}</p>}{!entry.reason && !entry.administrator && <p className="timeline-detail">{entry.detail}</p>}</div></li>)}</ol> : <div className="profile-empty">{t('playerProfileNoManagement')}</div>}
          {query.data.management.length > 50 && <Pagination offset={managementOffset} count={query.data.management.slice(managementOffset, managementOffset + 50).length} total={query.data.management.length} pending={query.isFetching} onPage={setManagementOffset} />}
          <h4><Flag size={16} />{t('playerReports')}</h4>
          {query.data.reports.length ? <ol className="player-timeline">{query.data.reports.map((report, index) => <li key={`${report.time}-${index}`}><span className="timeline-dot" /><div className="timeline-entry"><div className="timeline-entry-head"><b>{reportReasons[report.reason] ? t(reportReasons[report.reason]) : report.reason}</b><code>{report.gameCode}</code><time dateTime={report.time}>{date(report.time)}</time></div><p>{t('reporter')}: {report.reporterName} · {t('reportedPlayer')}: {report.reportedName || t('unknown')}</p><p className="timeline-detail">{report.outcome === 'Reported' ? t('reportRecorded') : report.outcome}</p></div></li>)}</ol> : <div className="profile-empty">{t('noReports')}</div>}
        </div>}
      </>}
    </MotionContent>
  </div>
}

function ProfileValues({ title, values }: { title: string; values: string[] }) {
  const { t } = useTranslation()
  return <section><h4>{title}</h4><div className="profile-values">{values.length ? values.map(value => <span key={value}>{value}</span>) : <span className="profile-value-empty">{t('playerProfileNoHistory')}</span>}</div></section>
}

function Pagination({ offset, count, total, pending, onPage }: { offset: number; count: number; total: number; pending: boolean; onPage: (offset: number) => void }) {
  const { t } = useTranslation()
  return <div className="chat-search-pagination"><button type="button" className="secondary-btn" disabled={offset === 0 || pending} onClick={() => onPage(Math.max(0, offset - 50))}>{t('chatSearchPrevious')}</button><span>{total ? offset + 1 : 0}–{offset + count} / {total}</span><button type="button" className="secondary-btn" disabled={offset + 50 >= total || pending} onClick={() => onPage(offset + 50)}>{t('chatSearchNext')}</button></div>
}

function ActivityTimeline({ connection, identity }: { connection: Connection; identity: string }) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState({ q: '', from: '', to: '' })
  const [filters, setFilters] = useState<PlayerActivityFilters>({ ...draft, identity })
  const [offset, setOffset] = useState(0)
  const query = useQuery({ queryKey: ['player-profile-activities', connection, filters, offset], queryFn: ({ signal }) => fetchPlayerActivities(connection, filters, offset, signal), enabled: Boolean(identity), retry: false, refetchInterval: 5000 })
  let previousDate = ''
  return <div>
    <form className="profile-filters" onSubmit={event => { event.preventDefault(); setFilters({ ...draft, identity }); setOffset(0) }}>
      <label className="profile-filter-search">{t('playerProfileSearch')}<input value={draft.q} onChange={e => setDraft({ ...draft, q: e.target.value })} /></label>
      <label>{t('chatSearchFrom')}<input type="datetime-local" value={draft.from} max={draft.to || undefined} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label>
      <label>{t('chatSearchTo')}<input type="datetime-local" value={draft.to} min={draft.from || undefined} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label>
      <button className="secondary-btn" type="submit"><Search size={14} />{t('playerProfileSearch')}</button>
    </form>
    {query.isError && <p className="setup-error" role="alert">{errorMessage(query.error)}</p>}
    {query.isPending && identity && <div className="profile-loading" role="status"><LoaderCircle className="spin" size={16} />{t('playerProfileLoading')}</div>}
    {!identity || query.data?.total === 0 ? <div className="profile-empty"><Clock3 size={22} />{t('noPlayerActivity')}</div> : query.data && <>
      <ol className="player-timeline">{query.data.entries.map((entry, index) => {
        const day = new Date(entry.timestamp).toLocaleDateString(i18n.resolvedLanguage)
        const heading = previousDate !== day; previousDate = day
        return <li key={`${entry.connectionId}-${entry.timestamp}-${index}`} className={heading ? 'timeline-new-day' : ''}>{heading && <h4 className="timeline-day">{day}</h4>}<span className="timeline-dot" /><div className="timeline-entry"><div className="timeline-entry-head"><b>{events[entry.eventType] ? t(events[entry.eventType]) : entry.eventType}</b>{entry.gameCode && <code>{entry.gameCode}</code>}<time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleTimeString(i18n.resolvedLanguage)}</time></div><p>{entry.name} <span className="timeline-detail">{entry.address}</span></p></div></li>
      })}</ol>
      <Pagination offset={offset} count={query.data.entries.length} total={query.data.total} pending={query.isFetching} onPage={setOffset} />
    </>}
  </div>
}

function ProfileChats({ connection, identity }: { connection: Connection; identity: string }) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState({ q: '', from: '', to: '', code: '' })
  const [filters, setFilters] = useState({ ...draft, player: '', identity })
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<ChatMessage | null>(null)
  const query = useQuery({ queryKey: ['player-profile-chats', connection, filters, offset], queryFn: ({ signal }) => searchChats(connection, filters, offset, signal), enabled: Boolean(identity), retry: false, staleTime: 15000 })
  if (selected) return <div><button type="button" className="secondary-btn" onClick={() => setSelected(null)}><ArrowLeft size={14} />{t('chatSearchBack')}</button><h4 className="profile-context-heading">{t('room')} {selected.code}</h4><ChatPanel key={selected.id} connection={connection} code={selected.code} initialDate={selected.timestamp.slice(0, 10)} initialMessageId={selected.id} /></div>
  return <div>
    <form className="profile-filters" onSubmit={event => { event.preventDefault(); setFilters({ ...draft, player: '', identity }); setOffset(0) }}>
      <label className="profile-filter-search">{t('chatSearchText')}<input value={draft.q} maxLength={200} onChange={e => setDraft({ ...draft, q: e.target.value })} /></label>
      <label>{t('chatSearchRoom')}<input value={draft.code} maxLength={6} onChange={e => setDraft({ ...draft, code: e.target.value.toUpperCase() })} /></label>
      <label>{t('chatSearchFrom')}<input type="datetime-local" value={draft.from} max={draft.to || undefined} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label>
      <label>{t('chatSearchTo')}<input type="datetime-local" value={draft.to} min={draft.from || undefined} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label>
      <button className="secondary-btn" type="submit"><Search size={14} />{t('playerProfileSearch')}</button>
    </form>
    {query.isError && <p className="setup-error" role="alert">{errorMessage(query.error)}</p>}
    {query.isPending && identity && <div className="profile-loading" role="status"><LoaderCircle className="spin" size={16} />{t('chatSearching')}</div>}
    {!identity || query.data?.total === 0 ? <div className="profile-empty"><MessageSquare size={22} />{t('chatSearchEmpty')}</div> : query.data && <>
      <div className="profile-chat-results">{query.data.messages.map(entry => <button type="button" className="profile-chat-message" key={entry.id} onClick={() => setSelected(entry)} aria-label={t('playerProfileChatContext', { room: entry.code })}>
        <span className="timeline-entry-head"><b>{entry.senderName}</b><code>{entry.code}</code><time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString(i18n.resolvedLanguage)}</time></span>
        <span className="profile-chat-text">{entry.message}</span>
        <span className="profile-chat-context">{entry.audience !== 'room' && <span>{t(entry.audience === 'host' ? 'chatToHost' : 'chatPrivate')} · {entry.recipientName || `#${entry.recipientClientId ?? '?'}`}</span>}<span>{t('playerProfileViewContext')}</span></span>
      </button>)}</div>
      <Pagination offset={offset} count={query.data.messages.length} total={query.data.total} pending={query.isFetching} onPage={setOffset} />
    </>}
  </div>
}
