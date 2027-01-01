import { useLayoutEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { History, MessageSquare, Send } from 'lucide-react'
import { Presence, Toast } from '../../components/Motion.tsx'
import { fetchChatHistory, sendMessage } from '../../lib/api.ts'
import { errorMessage } from '../../localization/i18n.ts'
import type { Connection, Game } from '../../types/types.ts'
import '../management/management.css'
import './chat.css'

export default function ChatPanel({ connection, code, game, initialDate = '', initialMessageId, onFindPlayer }: { connection: Connection; code: string; game?: Game; initialDate?: string; initialMessageId?: string; onFindPlayer?: (query: string) => void }) {
  const { t } = useTranslation()
  const [date, setDate] = useState(initialDate)
  return <div className="room-chat">
    <ChatTimeline connection={connection} code={code} game={game} date={date} onDate={setDate} initialMessageId={initialMessageId} onFindPlayer={onFindPlayer} />
    {!game && <p className="chat-offline">{t('chatArchiveOnly')}</p>}
  </div>
}

function ChatTimeline({ connection, code, game, date, onDate, initialMessageId, onFindPlayer }: { connection: Connection; code: string; game?: Game; date: string; onDate: (date: string) => void; initialMessageId?: string; onFindPlayer?: (query: string) => void }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [message, setMessage] = useState('')
  const [recipient, setRecipient] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const didScrollToTarget = useRef(false)
  const olderHeight = useRef<number | null>(null)
  const query = useInfiniteQuery({
    queryKey: ['chat', connection, code, date, initialMessageId], initialPageParam: undefined as { before: string; date: string } | undefined,
    queryFn: ({ pageParam, signal }) => fetchChatHistory(connection, code, pageParam?.date ?? (date || undefined), pageParam?.before, signal, pageParam ? undefined : initialMessageId),
    getNextPageParam: last => last.hasMore && last.messages[0] ? { before: last.messages[0].id, date: last.date } : undefined,
    refetchInterval: date || initialMessageId ? false : 1000, retry: false,
  })
  const latest = query.data?.pages[0]
  const messages = query.data?.pages.slice().reverse().flatMap(page => page.messages) ?? []
  const first = messages[0]?.id
  const last = messages[messages.length - 1]?.id
  useLayoutEffect(() => { atBottom.current = true; olderHeight.current = null }, [date])
  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    if (initialMessageId && !didScrollToTarget.current) {
      const target = element.querySelector<HTMLElement>(`[data-chat-message="${initialMessageId}"]`)
      if (target) {
        target.scrollIntoView({ block: 'center' })
        didScrollToTarget.current = true
        atBottom.current = false
        return
      }
    }
    if (olderHeight.current !== null) {
      element.scrollTop += element.scrollHeight - olderHeight.current
      olderHeight.current = null
    } else if (atBottom.current) element.scrollTop = element.scrollHeight
  }, [date, first, last])
  async function older() {
    if (!viewport.current || query.isFetching) return
    olderHeight.current = viewport.current.scrollHeight
    const result = await query.fetchNextPage()
    if (result.isError) olderHeight.current = null
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending || !game || !message.trim()) return
    if (recipient && !game.players.some(player => player.clientId === Number(recipient))) {
      setNotice({ text: t('chatRecipientUnavailable'), error: true }); return
    }
    setPending(true)
    try {
      const result = await sendMessage(connection, message.trim(), code, recipient ? Number(recipient) : undefined)
      setNotice({ text: t('messageResult', result), error: result.failed > 0 || result.skipped > 0 || result.delivered === 0 })
      if (result.delivered > 0) {
        setMessage(''); atBottom.current = true
        if (date) onDate('')
      }
      await Promise.all([client.invalidateQueries({ queryKey: ['chat', connection, code] }), client.invalidateQueries({ queryKey: ['audit', connection] })])
    } catch (error) { setNotice({ text: errorMessage(error), error: true }) }
    finally { setPending(false) }
  }
  const staleRecipient = recipient && !game?.players.some(player => player.clientId === Number(recipient))
  return <>
    <div className="chat-toolbar"><span><MessageSquare size={17} />{code}</span><label>{t('chatDate')}<select aria-label={t('chatDate')} value={date} onChange={event => onDate(event.target.value)}><option value="">{t('chatLatest')}</option>{[...new Set([...(latest?.dates ?? []), ...(date ? [date] : [])])].map(day => <option key={day} value={day}>{day}</option>)}</select></label><small>{latest?.date} · UTC</small></div>
    {query.isError && <div className="setup-error" role="alert">{errorMessage(query.error)} <button type="button" className="text-action" onClick={() => void query.refetch()}>{t('chatRetry')}</button></div>}
    <div className="chat-history" ref={viewport} role="log" aria-label={t('chatHistory')} onScroll={() => {
      const el = viewport.current
      if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64
    }}>
      {query.hasNextPage && <button type="button" className="secondary-btn chat-older" disabled={query.isFetching} onClick={() => void older()}><History size={14} />{t(query.isFetchingNextPage ? 'chatLoading' : 'chatOlder')}</button>}
      {query.isPending ? <div className="chat-empty">{t('chatLoading')}</div> : messages.length === 0 && !query.isError ? <div className="chat-empty"><MessageSquare size={28} />{t('chatEmpty')}</div> : null}
      {messages.map((entry, index) => <div key={entry.id}>
        {(index === 0 || messages[index - 1].sessionId !== entry.sessionId) && <div className="chat-session">{t('chatSession')} · {new Date(entry.timestamp).toLocaleString(i18n.resolvedLanguage)}</div>}
        <article data-chat-message={entry.id} className={`chat-entry ${entry.source === 'panel' ? 'chat-from-panel' : ''} ${entry.id === initialMessageId ? 'chat-entry-target' : ''}`}>
          <div className="chat-entry-meta">{entry.source === 'player' && onFindPlayer ? <button type="button" className="player-info-button" onClick={() => onFindPlayer(entry.senderFriendCode || entry.senderAddress || entry.senderName)}>{entry.senderName || t('unknown')}</button> : <b>{entry.senderName || t('unknown')}</b>}{entry.source === 'panel' && <span className="chat-badge">{t('chatPanel')}</span>}<time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleTimeString(i18n.resolvedLanguage)}</time></div>
          {entry.audience !== 'room' && <div className="chat-audience">{t(entry.audience === 'host' ? 'chatToHost' : 'chatPrivate')} · {entry.recipientName || (entry.recipientClientId == null ? t('unknown') : `#${entry.recipientClientId}`)}</div>}
          <p className="chat-bubble">{entry.message}</p>
        </article>
      </div>)}
    </div>
    <form className="chat-composer management-form" onSubmit={event => void submit(event)}>
      <label className="chat-recipient">{t('chatRecipient')}<select value={recipient} disabled={pending || !game} onChange={event => setRecipient(event.target.value)}><option value="">{t('chatEveryone')}</option>{game?.players.map(player => <option key={player.clientId} value={player.clientId}>{player.name} · #{player.clientId}</option>)}{staleRecipient && <option value={recipient}>{t('chatRecipientUnavailable')}</option>}</select></label>
      <label className="chat-draft"><span>{t('messageContent')}</span><textarea rows={2} maxLength={250} value={message} disabled={pending || !game} placeholder={t(game ? 'messagePlaceholder' : 'chatArchiveOnly')} onChange={event => setMessage(event.target.value.replace(/[\r\n\t]/g, ' '))} /></label>
      <div className="composer-footer"><small>{message.length} / 250</small><button className="primary-btn" disabled={pending || !game || !message.trim() || Boolean(staleRecipient)}><Send size={15} />{t(pending ? 'sendingMessage' : 'sendRoomMessage')}</button></div>
    </form>
    <Presence>{notice && <Toast notificationKey={notice} onDismiss={() => setNotice(null)} role={notice.error ? 'alert' : 'status'}>{notice.text}</Toast>}</Presence>
  </>
}
