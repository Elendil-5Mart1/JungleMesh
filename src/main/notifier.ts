//* Unread messages, Windows notifications and red badge on the taskbar icon
// Everything happens in the main process: it is the one that knows which window has focus.
import { app, BrowserWindow, Notification, type NativeImage } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { markKey, type AppSettings, type ChatMessage, type CoreState, type UnreadCounts, type UnreadMark, type UnreadMarks } from '../shared/types'
import { unreadDot } from './icons'
import { t } from '../shared/i18n'
import { allWindows, getWindow } from './windows'
import { stopFlashing } from './flash'

// What we need to know about a conversation (DM or room) to signal it
export interface ConvInfo {
  windowId: string // 'chat:<key>' or 'room:<key>'
  title: string // notification title
  open: () => void
}

interface NotifierDeps {
  myKey: () => string
  describe: (convId: string, msg: ChatMessage) => ConvInfo
  openHome: () => void
  openIncoming: (key: string) => void // incoming call popup
  closeIncoming: (key: string) => void
  settings: () => AppSettings
  joinedAt: (room: string) => number // date I joined a room: older messages are its history
  onChange: (unread: UnreadCounts, marks: UnreadMarks) => void // notify the windows (badges, channels in bold)
}

const MAX_MARKS = 500 // channel ids come from the members: they cannot grow the file endlessly

//& Saved marks: { key: { count, since } }, or { key: count } up to 0.4.1 (and on the phone)
// Without a date (old format), the "new messages" line has no place: it is put at the very end, so not shown.
const cleanMarks = (raw: unknown): UnreadMarks => {
  const out: UnreadMarks = {}
  for (const [key, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const { count, since } = (typeof value === 'number' ? { count: value, since: Date.now() } : (value ?? {})) as Partial<UnreadMark>
    if (Number.isSafeInteger(count) && count! > 0 && Number.isFinite(since)) out[key] = { count: count!, since: since! }
  }
  return out
}

//& Readable preview of a markdown message (a notification only shows plain text)
const preview = (text: string): string => {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' [code] ')
    .replace(/[`*_~>#|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > 120 ? `${plain.slice(0, 117)}…` : plain
}

export const createNotifier = (deps: NotifierDeps) => {
  const file = join(app.getPath('userData'), 'unread.json')
  let marks: UnreadMarks = {} // a friend, or a channel of a room (see markKey) → its unread messages
  try {
    marks = cleanMarks(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    // no file yet: nothing unread
  }
  // What each conversation window displays (a channel, '' = a private conversation, null = nothing to read).
  // Nothing recorded yet = still loading: its messages are not read yet.
  const viewing = new WeakMap<BrowserWindow, string | null>()
  const reads = (win: BrowserWindow | undefined, channel: string): boolean => !!win?.isFocused() && viewing.get(win) === channel

  let lastState: CoreState | null = null
  let dot: NativeImage | null = null // created on first use (after app.whenReady)
  const knownInvites = new Set<string>() // 'friend:<key>' / 'room:<key>' already signaled
  // A notification that is not referenced can be picked up by the garbage collector,
  // and its click would then do nothing: we keep them until they are closed.
  const alive = new Set<Notification>()

  // Badges: one number per friend or room. Muted conversations have none (their channels stay in bold), nor do
  // channels that do not exist: deleted, or whose creation has not reached us yet (their marks are kept for then).
  const counts = (): UnreadCounts => {
    const { muted } = deps.settings()
    const rooms = new Map(lastState?.rooms.map((r) => [r.key, r.channels]))
    const out: UnreadCounts = {}
    for (const [key, mark] of Object.entries(marks)) {
      const [convId, channel] = key.split('/')
      if (muted.includes(convId)) continue
      if (channel && rooms.get(convId)?.some((c) => c.id === channel) === false) continue
      out[convId] = (out[convId] ?? 0) + mark.count
    }
    return out
  }
  const total = (): number => Object.values(counts()).reduce((a, b) => a + b, 0)

  // Badge on the windows (in practice only the home window has a taskbar button)
  const applyOverlay = (): void => {
    const n = total()
    dot ??= unreadDot()
    // (the overlay icon is a Windows taskbar feature)
    if (process.platform === 'win32') {
      for (const win of allWindows()) win.setOverlayIcon(n > 0 ? dot : null, n > 0 ? t('tray.unread', { count: n }) : '')
    }
    stopFlash()
  }

  // Windows keeps a flashing button lit until THAT window gets the focus. Messages read in their
  // own window (or a call answered) must switch the home window off too, without a detour through it.
  const stopFlash = (): void => {
    if (total() > 0 || ringing.size > 0) return
    const home = getWindow('home')
    if (home) stopFlashing(home) // flashFrame(false) alone leaves the button red on Windows 11
  }

  // A friend coming back online delivers all their waiting messages in one go: the counters change
  // N times in the same turn, but the file, the badge and the windows are only updated once
  let flushQueued = false
  const changed = (): void => {
    if (flushQueued) return
    flushQueued = true
    setImmediate(() => {
      flushQueued = false
      try {
        writeFileSync(file, JSON.stringify(marks))
      } catch (err) {
        console.error('unread: write failed', err)
      }
      applyOverlay()
      const now = counts()
      sent = JSON.stringify(now)
      deps.onChange(now, { ...marks })
    })
  }
  let sent = '' // last badges sent: a channel deleted, a conversation muted… change them without any new message

  // One toast per conversation every few seconds at most (the next ones would only pile up in the action center)
  const TOAST_GAP_MS = 4000
  const lastToast = new Map<string, number>()
  const toastAllowed = (convId: string): boolean => {
    const now = Date.now()
    if (now - (lastToast.get(convId) ?? 0) < TOAST_GAP_MS) return false
    lastToast.set(convId, now)
    return true
  }

  // Our own notification sound, played by a window (the main process cannot play audio).
  // At most one every 800 ms: a burst of messages makes one sound, not ten. false = no window to play it.
  let lastSound = 0
  const playSound = (): boolean => {
    if (!deps.settings().notifSound) return true // sound off: and not the Windows one either
    const win = getWindow('home') ?? allWindows()[0]
    if (!win) return false
    const now = Date.now()
    if (now - lastSound > 800) win.webContents.send('notify:sound')
    lastSound = now
    return true
  }

  // Incoming call: a friend is in our 1-to-1 call and I am not (yet). A popup per caller
  // (Join / Decline), and one window rings, like the notification sound.
  const ringing = new Set<string>() // keys of the friends calling me
  const declined = new Set<string>() // calls refused: silent until this friend leaves the call
  let ringWindow: BrowserWindow | null = null
  const updateRing = (state: CoreState): void => {
    const me = deps.myKey()
    const calling = state.friends
      .filter((f) => f.status === 'accepted' && f.call.includes(f.key) && !f.call.includes(me) && !deps.settings().muted.includes(f.key))
      .map((f) => f.key)
    for (const key of declined) if (!calling.includes(key)) declined.delete(key) // call over: may ring again next time
    const now = new Set(calling.filter((key) => !declined.has(key)))
    for (const key of now) {
      if (ringing.has(key)) continue
      deps.openIncoming(key)
      const home = getWindow('home')
      if (home && !home.isFocused() && deps.settings().flash) home.flashFrame(true)
    }
    for (const key of ringing) if (!now.has(key)) deps.closeIncoming(key) // answered, refused or hung up
    ringing.clear()
    for (const key of now) ringing.add(key)
    stopFlash()
    const ring = ringing.size > 0 && deps.settings().ringtone
    if (ringWindow?.isDestroyed()) ringWindow = null // closed while ringing: another window takes over
    if (ring && !ringWindow) {
      const win = getWindow('home') ?? allWindows()[0] ?? null
      ringWindow = win
      const play = (): void => {
        if (ringWindow === win && !win?.isDestroyed()) win?.webContents.send('notify:ring', true)
      }
      // No window open (app in the tray): it is the popup we just opened, which is not listening yet
      if (win?.webContents.isLoading()) win.webContents.once('did-finish-load', play)
      else play()
    } else if (!ring && ringWindow) {
      if (!ringWindow.isDestroyed()) ringWindow.webContents.send('notify:ring', false)
      ringWindow = null
    }
  }

  // `silent`: our own sound already played (otherwise Windows plays its default toast sound)
  const notify = (title: string, body: string, onClick: () => void, silent = false): void => {
    if (!Notification.isSupported()) return
    const n = new Notification({ title, body, silent })
    alive.add(n)
    n.on('click', () => {
      alive.delete(n)
      onClick()
    })
    n.on('close', () => alive.delete(n))
    n.show()
  }

  // Does an app window have focus? If so, no toast (the badge is enough)
  const appFocused = (): boolean => BrowserWindow.getFocusedWindow() !== null

  return {
    getUnread: counts,
    getMarks: (): UnreadMarks => ({ ...marks }),
    notify,

    // New message received (the core also emits MY messages and system messages: ignored)
    onMessage(convId: string, msg: ChatMessage): void {
      if (msg.system || msg.from === deps.myKey()) return
      const conv = deps.describe(convId, msg)
      const isRoom = conv.windowId.startsWith('room:')
      // History downloaded when joining a room: written before I was in it, nothing new to signal
      if (isRoom && msg.ts < deps.joinedAt(convId)) return
      const channel = isRoom ? (msg.channel ?? 'general') : ''
      const win = getWindow(conv.windowId)
      if (reads(win, channel)) return // already in front of the user: nothing to signal

      const key = markKey(convId, channel)
      const mark = marks[key]
      if (mark || Object.keys(marks).length < MAX_MARKS) {
        marks[key] = { count: (mark?.count ?? 0) + 1, since: Math.min(mark?.since ?? Infinity, msg.ts) }
      }
      changed()
      if (deps.settings().muted.includes(convId)) return // muted: no badge (see counts), no sound, no toast
      if (win?.isFocused()) return // another channel of the room in front of the user: in bold, that is enough
      // Only the home window flashes (one red button, not one per conversation)
      const home = getWindow('home')
      if (home && !home.isFocused() && deps.settings().flash) home.flashFrame(true)
      const played = playSound()
      if (!appFocused() && deps.settings().notifications && toastAllowed(convId)) {
        const body = deps.settings().hideNotificationContent ? t('notif.newMessage') : preview(msg.file ? `📎 ${msg.file.name}` : msg.text)
        notify(conv.title, body, conv.open, played)
      }
    },

    // Read: a private conversation or a channel (`channel`), or a whole room with all its channels (no channel given)
    markRead(convId: string, channel?: string): void {
      const keys =
        channel !== undefined
          ? [markKey(convId, channel)]
          : Object.keys(marks).filter((key) => key === convId || key.startsWith(`${convId}/`))
      const read = keys.filter((key) => marks[key])
      for (const key of read) delete marks[key]
      if (read.length > 0) changed()
    },

    // A conversation window says what it displays, or comes to the foreground → what it displays is read
    setViewing(win: BrowserWindow, convId: string, channel: string | null): void {
      viewing.set(win, channel)
      this.onFocus(win, convId)
    },
    onFocus(win: BrowserWindow, convId: string): void {
      const channel = viewing.get(win)
      if (typeof channel === 'string' && win.isFocused()) this.markRead(convId, channel)
    },

    // New friend request or room invitation? (comparison with the ones already known)
    onState(state: CoreState, silent = false): void {
      lastState = state
      const current = new Map<string, string>() // id → notification text
      for (const f of state.friends) if (f.status === 'incoming') current.set(`friend:${f.key}`, t('notif.friendRequest', { name: f.name }))
      for (const r of state.rooms) {
        if (r.status === 'invited') current.set(`room:${r.key}`, t('notif.roomInvite', { who: r.invitedBy, room: r.name }))
      }
      for (const [id, text] of current) {
        if (knownInvites.has(id)) continue
        knownInvites.add(id)
        const title = t(id.startsWith('room:') ? 'notif.roomInviteTitle' : 'notif.friendRequestTitle')
        if (silent) continue
        const played = playSound()
        if (!appFocused() && deps.settings().notifications) notify(title, text, deps.openHome, played)
      }
      // Accepted or declined: we forget it (it may notify again later)
      for (const id of knownInvites) if (!current.has(id)) knownInvites.delete(id)
      // Friend removed, room left or deleted: its counter goes too (nothing is left to click on to read it,
      // the red badge would stay for ever)
      const known = new Set([...state.friends.map((f) => f.key), ...state.rooms.map((r) => r.key)])
      const gone = Object.keys(marks).filter((key) => !known.has(key.split('/')[0]))
      for (const key of gone) delete marks[key]
      // Old format (no channel): the messages of a room go to its default channel
      const old = state.rooms.filter((r) => marks[r.key])
      for (const { key } of old) {
        marks[markKey(key, 'general')] ??= marks[key]
        delete marks[key]
      }
      if (gone.length > 0 || old.length > 0 || JSON.stringify(counts()) !== sent) changed()
      updateRing(state)
    },

    // "Decline" in the popup: this call stops ringing here (the caller is not told, they just wait)
    decline(key: string): void {
      declined.add(key)
      if (lastState) updateRing(lastState)
    },

    // When a window opens: apply the current badge to it
    refreshOverlay: applyOverlay
  }
}
