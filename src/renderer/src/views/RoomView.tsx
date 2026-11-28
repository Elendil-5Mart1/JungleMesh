//* Room window, Discord layout:
// [ navigation: room + channels ] [ chat of the selected channel ] [ members ]
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { markKey, type ChannelKind, type ChatMessage } from '../../../shared/types'
import { useCoreStore } from '@/stores/useCoreStore'
import { Avatar } from '@/components/Avatar'
import { Badge } from '@/components/Badge'
import { MessageList, type Author } from '@/components/MessageList'
import { Composer } from '@/components/Composer'
import { RoomSettings } from '@/components/RoomSettings'
import { useTranslation } from 'react-i18next'
import { cleanError } from '@/utils/errors'
import { useVoice } from '@/voice/useVoice'
import { useVideoStats, statLines } from '@/voice/useVideoStats'
import { screenTiles } from '@/voice/screenTiles'
import { CallStage, type StageMember } from '@/components/CallStage'
import { CallControls } from '@/components/CallControls'
import { MicTag } from '@/components/MicTag'
import { VoiceRing } from '@/components/VoiceRing'
import { Splitter, useColumnWidth } from '@/components/Splitter'
import { ContextMenu, MenuItem, MenuVolume, type MenuSpot } from '@/components/ContextMenu'
import { Icon } from '@/components/Icon'
import { getVoiceVolume, saveVoiceVolume } from '@/utils/voiceVolume'
import { sendMessage, type OnSent } from '@/utils/sendMessage'

const EMPTY: never[] = [] // stable reference: avoids an infinite re-render with Zustand

// Channel of a message ('general' if missing: old messages, system messages)
const channelOf = (m: ChatMessage): string => m.channel ?? 'general'

// Last channel opened in this room, remembered in THIS window (simple convenience)
const lastChannelKey = (roomKey: string): string => `channel:${roomKey}`
const loadLastChannel = (roomKey: string): string => {
  try {
    return localStorage.getItem(lastChannelKey(roomKey)) ?? 'general'
  } catch {
    return 'general'
  }
}

// `openOn`: channel to show first (window opened by a click on a notification)
export const RoomView = ({ roomKey, openOn }: { roomKey: string; openOn?: string }) => {
  const { t } = useTranslation()
  const me = useCoreStore((s) => s.me)
  const room = useCoreStore((s) => s.rooms?.find((r) => r.key === roomKey))
  const friends = useCoreStore((s) => s.friends) ?? EMPTY
  const messages = useCoreStore((s) => s.messages[roomKey] ?? EMPTY)
  const settings = useCoreStore((s) => s.settings)
  const loadHistory = useCoreStore((s) => s.loadHistory)

  const [channelId, setChannelId] = useState(() => openOn ?? loadLastChannel(roomKey))
  const [creating, setCreating] = useState<ChannelKind | null>(null) // "new channel" form
  const [newChannel, setNewChannel] = useState('')
  const [inviting, setInviting] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [menu, setMenu] = useState<{ key: string; spot: MenuSpot } | null>(null) // right click on a person
  const [chanMenu, setChanMenu] = useState<{ id: string; spot: MenuSpot } | null>(null) // right click on a channel
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null) // channel renamed in place
  const [volume, setVolume] = useState(1) // volume of the person in the open menu
  const [error, setError] = useState('')
  // Resizable side columns (width remembered)
  const [navWidth, setNavWidth] = useColumnWidth('room:navWidth', 220, 140, 400)
  const [membersWidth, setMembersWidth] = useColumnWidth('room:membersWidth', 220, 120, 360)
  // Unread messages per channel (kept by the main process) → the other channels show "unread" in bold, with their count
  const marks = useCoreStore((s) => s.marks)
  // Muted room: in bold only, like its line in the home window (nothing until the settings are loaded)
  const counted = useCoreStore((s) => !!s.settings && !s.settings.muted.includes(roomKey))

  // Voice call (only one channel at a time): microphone + WebRTC connections with the other participants
  const voice = useVoice(roomKey, me?.publicKey, room?.voice)
  const [showStats, setShowStats] = useState(false) // video diagnostic on the tiles
  const videoStats = useVideoStats(voice.session, showStats && !!voice.activeChan)

  // History reloads when the status changes (e.g. "joining" → "joined")
  useEffect(() => {
    void loadHistory(roomKey)
  }, [roomKey, room?.status, loadHistory])

  useEffect(() => {
    if (room) document.title = room.name
  }, [room?.name])

  // Voice channel deleted (or room without this channel) during the call: we hang up
  useEffect(() => {
    if (voice.activeChan && room && !room.channels.some((c) => c.id === voice.activeChan)) voice.leave()
  }, [room?.channels, voice.activeChan])

  // Messages grouped by channel (recomputed only when the list changes)
  const byChannel = useMemo(() => {
    const map: Record<string, ChatMessage[]> = {}
    for (const m of messages) (map[channelOf(m)] ??= []).push(m)
    return map
  }, [messages])

  // Remembered whatever opened it (click, notification, "Join stream")
  useEffect(() => {
    try {
      localStorage.setItem(lastChannelKey(roomKey), channelId)
    } catch {
      // storage unavailable: we do not need it to work
    }
  }, [roomKey, channelId])

  // Notification clicked while this window is already open: it shows the channel of the message
  useEffect(() => window.api.onOpenChannel(setChannelId), [])

  if (!room) return <div className="home home--loading">{t('room.notFound')}</div>

  // Selected channel gone (or unknown id) → back to the general channel
  const channel = room.channels.find((c) => c.id === channelId) ?? room.channels[0]
  const textChannels = room.channels.filter((c) => c.kind === 'text')
  const voiceChannels = room.channels.filter((c) => c.kind === 'voice')

  // A click on a voice channel selects it AND joins the call (like Discord)
  const openChannel = (c: (typeof room.channels)[number]): void => {
    setChannelId(c.id)
    if (c.kind === 'voice' && room.status === 'joined') void voice.join(c.id)
  }

  // Runs an action and displays the error, if any
  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action()
      setError('')
      return true
    } catch (err) {
      setError(cleanError(err))
      return false
    }
  }

  const send = async (text: string, files: File[], onSent: OnSent): Promise<void> => {
    if (!(await run(() => sendMessage(roomKey, text, files, onSent, channel.id)))) throw new Error('send failed') // keeps the text
  }

  const createChannel = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!creating) return
    if (await run(() => window.api.createChannel(roomKey, newChannel, creating))) {
      setNewChannel('')
      setCreating(null)
    }
  }

  // Channel renamed in place (right click › Rename): Enter saves, Escape or leaving the field cancels
  const submitRename = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!renaming) return
    if (await run(() => window.api.renameChannel(roomKey, renaming.id, renaming.name))) setRenaming(null)
  }

  // Right click on a channel. 'general' is the default channel: it can be neither renamed nor deleted.
  // No item for this channel (member on 'general'): no menu at all.
  const openChanMenu = (c: (typeof room.channels)[number]) => (e: React.MouseEvent) => {
    const manageable = room.isOwner && c.id !== 'general'
    if (!manageable && c.kind !== 'text') return
    e.preventDefault()
    setChanMenu({ id: c.id, spot: { x: e.clientX, y: e.clientY } })
  }

  const author = (key: string): Author => {
    const m = room.members.find((x) => x.key === key)
    return { name: m?.name ?? key.slice(0, 8), avatar: m?.avatar ?? null }
  }

  // Invitable friends: accepted, neither members nor already invited
  const invitable = friends.filter(
    (f) => f.status === 'accepted' && !room.members.some((m) => m.key === f.key) && !room.pendingInvites.includes(f.key)
  )
  const pending = friends.filter((f) => room.pendingInvites.includes(f.key))
  const online = room.members.filter((m) => m.online)
  const offline = room.members.filter((m) => !m.online)

  // Right click on a person (member list, voice channel list or voice view)
  const openMenu = (key: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    if (key !== me?.publicKey) setVolume(getVoiceVolume(key))
    setMenu({ key, spot: { x: e.clientX, y: e.clientY } })
  }

  const changeVolume = (key: string, value: number): void => {
    setVolume(value)
    saveVoiceVolume(key, value)
    voice.session.current?.setVolume(key, value)
  }

  // Who shares their screen: announced to the whole room, or (versions up to 0.4.1) only to the people in the call
  const isSharing = (key: string): boolean => room.sharing.includes(key) || !!voice.status?.sharing.includes(key)
  const renderLive = (key: string) =>
    isSharing(key) && (
      <span className="live-tag" title={t('room.sharing')}>
        <Icon name="screen" size={12} /> {t('stage.live')}
      </span>
    )

  // "Join stream": goes to their voice channel (joins it if needed) and watches their screen
  const joinStream = (key: string): void => {
    const chan = Object.keys(room.voice).find((id) => room.voice[id].includes(key))
    if (!chan || key === me?.publicKey || !isSharing(key) || room.status !== 'joined') return
    setChannelId(chan)
    voice.joinStream(chan, key)
  }

  // Green ring around the avatar of someone who is speaking (only visible if we are in this channel)
  const renderRing = (key: string, avatar: React.ReactNode) => (
    <VoiceRing speaking={voice.status?.speaking.includes(key)}>{avatar}</VoiceRing>
  )

  // A group of channels in the navigation (text or voice).
  // Render function and NOT a component: a component declared here would be recreated on every
  // render, and the "new channel" field would lose focus on every typed letter.
  const renderGroup = (kind: ChannelKind, title: string, list: typeof room.channels) => (
    <section className="room-nav__group">
      <h2 className="room-nav__title">
        {title}
        {room.isOwner && (
          <button
            type="button"
            className="room-nav__add"
            title={t(kind === 'text' ? 'room.createText' : 'room.createVoice')}
            onClick={() => setCreating(creating === kind ? null : kind)}
          >
            <Icon name={creating === kind ? 'close' : 'plus'} size={16} />
          </button>
        )}
      </h2>
      {creating === kind && (
        <form className="room-nav__form" onSubmit={createChannel}>
          <input
            autoFocus
            placeholder={t(kind === 'text' ? 'room.newTextName' : 'room.newVoiceName')}
            value={newChannel}
            onChange={(e) => setNewChannel(e.target.value)}
          />
        </form>
      )}
      {list.map((c) => {
        const unseen = c.kind === 'text' && c.id !== channel.id ? marks?.[markKey(roomKey, c.id)]?.count : 0
        return (
          <div key={c.id}>
            {renaming?.id === c.id ? (
              <form className="room-nav__form" onSubmit={(e) => void submitRename(e)}>
                <input
                  autoFocus
                  maxLength={32}
                  value={renaming.name}
                  onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                  onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                  onBlur={() => setRenaming(null)}
                />
              </form>
            ) : (
              <button
                type="button"
                className={`room-nav__channel ${c.id === channel.id ? 'room-nav__channel--active' : ''} ${unseen ? 'room-nav__channel--unread' : ''}`}
                onClick={() => openChannel(c)}
                onContextMenu={openChanMenu(c)}
              >
                <span className="room-nav__icon">{c.kind === 'text' ? '#' : <Icon name="volume" size={16} />}</span>
                <span className="room-nav__name">{c.name}</span>
                {counted && <Badge count={unseen} />}
              </button>
            )}
            {/* Who is in this voice channel */}
            {c.kind === 'voice' && (room.voice[c.id]?.length ?? 0) > 0 && (
              <div className="voicers">
                {room.voice[c.id].map((key) => {
                  const a = author(key)
                  return (
                    <div
                      key={key}
                      className="voicers__user"
                      title={isSharing(key) && key !== me?.publicKey ? t('room.joinHint') : undefined}
                      onContextMenu={openMenu(key)}
                      onDoubleClick={() => joinStream(key)}
                    >
                      {renderRing(key, <Avatar src={a.avatar} name={a.name} seed={key} size={22} />)}
                      <span className="room-nav__name">{a.name}</span>
                      <MicTag state={room.mics[key]} />
                      {renderLive(key)}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )

  return (
    <div
      className="room"
      style={{ '--nav-w': `${navWidth}px`, '--members-w': `${membersWidth}px` } as React.CSSProperties}
    >
      {/*& Left column: the room and its channels */}
      <nav className="room-nav">
        <header className="room-nav__header">
          <Avatar
            src={room.avatar}
            name={room.name}
            seed={room.key}
            size={36}
            onChange={room.isOwner ? (avatar) => window.api.setRoomAvatar(roomKey, avatar) : undefined}
          />
          <h1 className="room-nav__room">{room.name}</h1>
          {/* Buttons on their own line under the name, aligned right */}
          <div className="room-nav__actions">
            {/* Any signed-up member can invite their own friends */}
            {room.status === 'joined' && (
              <button
                type="button"
                className={`room-nav__invite ${inviting ? 'room-nav__invite--on' : ''}`}
                title={t('room.inviteFriends')}
                onClick={() => setInviting(!inviting)}
              >
                <Icon name="userPlus" size={18} />
              </button>
            )}
            <button
              type="button"
              className="room-nav__invite"
              title={t('roomSettings.title')}
              onClick={() => setSettingsOpen(true)}
            >
              <Icon name="settings" size={18} />
            </button>
          </div>
        </header>

        {/* Invitation panel */}
        {inviting && (
          <section className="room-nav__invites">
            {invitable.length === 0 && <p className="room-nav__hint">{t('room.allInvited')}</p>}
            {invitable.map((f) => (
              <button
                key={f.key}
                type="button"
                className="room-nav__friend"
                onClick={() => void run(() => window.api.inviteToRoom(roomKey, f.key))}
              >
                <Avatar src={f.avatar} name={f.name} seed={f.key} size={24} status={f.online ? 'online' : 'offline'} />
                {f.name}
              </button>
            ))}
            {pending.length > 0 && (
              <p className="room-nav__hint">
                {t('room.pendingInvites', { names: pending.map((f) => f.name).join(', ') })}
                {pending.some((f) => !f.online) && ` ${t('room.pendingOffline')}`}
              </p>
            )}
          </section>
        )}

        <div className="room-nav__channels">
          {renderGroup('text', t('room.textChannels'), textChannels)}
          {renderGroup('voice', t('room.voiceChannels'), voiceChannels)}
        </div>

        {/* Call in progress: reminder + hang up, even when reading a text channel */}
        {voice.activeChan && (
          <div className="voice-bar">
            <span className="voice-bar__where">
              <Icon name="volume" size={16} /> {room.channels.find((c) => c.id === voice.activeChan)?.name ?? t('room.voice')}
            </span>
            <button type="button" className="voice__btn voice__btn--leave" title={t('room.hangUp')} onClick={voice.leave}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}

        {/* Me, at the bottom of the column (like Discord) */}
        {me && (
          <footer className="room-nav__me">
            {renderRing(me.publicKey, <Avatar src={me.avatar} name={me.name} seed={me.publicKey} size={32} status="online" />)}
            <span className="room-nav__name">{me.name}</span>
          </footer>
        )}
      </nav>
      <Splitter side="left" width={navWidth} onChange={setNavWidth} />

      {/*& Center: the selected channel */}
      <div className="chat room__chat">
        <header className="chat__header">
          <span className="room__hash">{channel.kind === 'text' ? '#' : <Icon name="volume" size={20} />}</span>
          <h1>{channel.name}</h1>
          <span className="room__count">{t('room.onlineCount', { online: online.length, total: room.members.length })}</span>
        </header>

        {error && <p className="chat__error">{error}</p>}
        {room.status === 'joining' && (
          <p className="room__banner">{t('room.waitingEnroll')}</p>
        )}

        {channel.kind === 'voice' ? (
          <div className="voice">
            {/* Participants: bubbles, or videos with click-to-focus (same stage as the private calls) */}
            <CallStage
              fill
              onMemberMenu={openMenu}
              members={[...(room.voice[channel.id] ?? []).map((key): StageMember => {
                const a = author(key)
                const inCall = voice.activeChan === channel.id
                const isMe = key === me?.publicKey
                const link = voice.status?.links[key] ?? 'connecting'
                return {
                  key,
                  name: a.name,
                  avatar: a.avatar,
                  video: inCall ? (isMe ? voice.status?.localVideo : voice.status?.videos[key]) : null,
                  mirror: isMe && (settings?.mirrorCamera ?? true),
                  speaking: inCall && voice.status?.speaking.includes(key),
                  mic: room.mics[key],
                  note: inCall && !isMe ? t(`room.link.${link}`) : undefined,
                  noteKind: link,
                  stats: showStats && !isMe ? statLines(videoStats[key]) : undefined
                }
              }),
              // Shared screens (only seen from inside the call), after the people
              ...(voice.activeChan === channel.id && me
                ? screenTiles(
                    voice,
                    (room.voice[channel.id] ?? []).map((key) => ({ key, ...author(key) })),
                    me.publicKey,
                    showStats ? videoStats : undefined
                  )
                : [])]}
            >
              {(room.voice[channel.id]?.length ?? 0) === 0 && (
                <p className="voice__hint">{t('room.nobody', { name: channel.name })}</p>
              )}
              {voice.error && <p className="chat__error">{voice.error}</p>}
              {voice.status?.phase === 'live' && voice.activeChan === channel.id ? (
                <CallControls voice={voice} showStats={showStats} onToggleStats={() => setShowStats((on) => !on)} />
              ) : (
                <button
                  type="button"
                  className="voice__btn voice__btn--join"
                  disabled={room.status !== 'joined' || voice.activeChan === channel.id}
                  onClick={() => void voice.join(channel.id)}
                >
                  {voice.activeChan === channel.id ? t('room.connecting') : t('room.joinVoice')}
                </button>
              )}
            </CallStage>
          </div>
        ) : (
          <>
            <MessageList
              key={channel.id} // another channel = a fresh list (scrolled to its bottom)
              convId={roomKey}
              channel={channel.id}
              messages={byChannel[channel.id] ?? EMPTY}
              myKey={me?.publicKey}
              author={author}
              empty={t('room.channelStart', { name: channel.name })}
              imageTtlHours={room.imageTtl ?? settings?.imageTtlHours}
              onDelete={(id) => void run(() => window.api.deleteMessage(roomKey, id))}
              onEdit={(id, text) => void run(() => window.api.editMessage(roomKey, id, text))}
              onReact={(id, to, emoji, on) => void run(() => window.api.react(roomKey, id, to, emoji, on))}
            />
            <Composer
              disabled={room.status !== 'joined'}
              placeholder={
                room.status === 'joined' ? t('room.sendIn', { name: channel.name }) : t('room.enrolling')
              }
              onSend={send}
              attachable
            />
          </>
        )}
      </div>
      <Splitter side="right" width={membersWidth} onChange={setMembersWidth} />

      {/*& Right column: members, online first (like Discord) */}
      <aside className="members">
        {[
          { title: t('room.online'), list: online },
          { title: t('room.offline'), list: offline }
        ].map(
          ({ title, list }) =>
            list.length > 0 && (
              <section key={title}>
                <h2 className="members__title">
                  {title} — {list.length}
                </h2>
                {[...list]
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((m) => (
                    <div
                      key={m.key}
                      className={`members__item ${m.online ? '' : 'members__item--offline'}`}
                      onContextMenu={openMenu(m.key)}
                      onDoubleClick={() => joinStream(m.key)}
                    >
                      {renderRing(
                        m.key,
                        <Avatar
                          src={m.avatar}
                          name={m.name}
                          seed={m.key}
                          size={32}
                          status={m.online ? 'online' : 'offline'}
                        />
                      )}
                      <span className="members__name">{m.name}</span>
                      {renderLive(m.key)}
                      {m.isOwner && (
                        <span className="members__owner" title={t('room.owner')}>
                          <Icon name="crown" size={14} />
                        </span>
                      )}
                    </div>
                  ))}
              </section>
            )
        )}
      </aside>

      {menu && (() => {
        const person = room.members.find((m) => m.key === menu.key)
        const name = person?.name ?? menu.key.slice(0, 8)
        const isMe = menu.key === me?.publicKey
        const friend = friends.find((f) => f.key === menu.key)
        const watching = !!voice.status?.screens[menu.key]
        const close = (): void => setMenu(null)
        return (
          <ContextMenu spot={menu.spot} onClose={close}>
            <div className="ctx__title">{name}</div>
            {/* Even for someone offline or outside my call: remembered, and applied as soon as we are in a call */}
            {!isMe && (
              <MenuVolume
                label={(percent) => t('menu.volume', { percent })}
                value={volume}
                onChange={(value) => changeVolume(menu.key, value)}
              />
            )}
            {!isMe && isSharing(menu.key) && (
              <MenuItem
                label={t(watching ? 'stage.unwatch' : 'menu.joinStream')}
                onSelect={() => {
                  if (watching) voice.watchScreen(menu.key, false)
                  else joinStream(menu.key)
                  close()
                }}
              />
            )}
            {!isMe && friend?.status === 'accepted' && (
              <MenuItem
                label={t('menu.openChat')}
                onSelect={() => {
                  void window.api.openChat(menu.key)
                  close()
                }}
              />
            )}
            {!isMe && !friend && (
              <MenuItem
                label={t('menu.addFriend')}
                onSelect={() => {
                  void window.api.addFriend(menu.key, name).catch((err) => setError(cleanError(err)))
                  close()
                }}
              />
            )}
            {room.isOwner && !isMe && !person?.isOwner && (
              <>
                <div className="ctx__sep" />
                <MenuItem
                  danger
                  label={t('menu.kick')}
                  confirmLabel={t('menu.kickConfirm')}
                  onSelect={() => {
                    void window.api.kickFromRoom(room.key, menu.key).catch((err) => setError(cleanError(err)))
                    close()
                  }}
                />
              </>
            )}
          </ContextMenu>
        )
      })()}

      {chanMenu && (() => {
        const c = room.channels.find((x) => x.id === chanMenu.id)
        if (!c) return null
        const manageable = room.isOwner && c.id !== 'general'
        const close = (): void => setChanMenu(null)
        return (
          <ContextMenu spot={chanMenu.spot} onClose={close}>
            <div className="ctx__title">{c.kind === 'text' ? `# ${c.name}` : c.name}</div>
            {c.kind === 'text' && (
              <MenuItem
                label={t('menu.markRead')}
                onSelect={() => {
                  void window.api.markRead(roomKey, c.id)
                  close()
                }}
              />
            )}
            {manageable && (
              <>
                <MenuItem
                  label={t('menu.renameChannel')}
                  onSelect={() => {
                    setRenaming({ id: c.id, name: c.name })
                    close()
                  }}
                />
                <div className="ctx__sep" />
                <MenuItem
                  danger
                  label={t('menu.deleteChannel')}
                  confirmLabel={t('menu.deleteChannelConfirm')}
                  onSelect={() => {
                    void run(() => window.api.deleteChannel(roomKey, c.id))
                    close()
                  }}
                />
              </>
            )}
          </ContextMenu>
        )
      })()}

      {settingsOpen && <RoomSettings room={room} myKey={me?.publicKey} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
