//* Voice channels, main-process side: who is in which channel, and WebRTC signaling relay.
// The audio itself does NOT go through here: the windows talk to each other over WebRTC (RTCPeerConnection).
// The P2P core only serves as a "switchboard" between room members:
// it announces presences and forwards the offers/answers (SDP) and ICE candidates.
import { t } from '../../shared/i18n'
import type { MicState } from '../../shared/types'

//& Types
// Messages exchanged on the Protomux control channel (same channel as the invitations)
export type VoiceControl =
  // "I am in this voice channel" (null = I left), whether I share my screen, and whether my microphone or my sound
  // is off (both fields ignored by versions up to 0.4.1)
  | { type: 'voice-state'; room: string; chan: string | null; screen?: boolean; mic?: MicState | null }
  | { type: 'voice-signal'; room: string; chan: string; data: unknown } // offer / answer / ICE candidate
  | { type: 'voice-decline'; room: string } // "I refuse your call" (1-to-1 call: the caller hangs up)

export interface VoiceSignal {
  from: string
  room: string
  chan: string
  data: unknown
}

export interface VoiceHost {
  // Keys of the room's signed-up members (me included), empty if the room is unknown
  members: (room: string) => string[]
  me: () => string
  send: (key: string, msg: VoiceControl) => boolean
  changed: () => void
  signal: (signal: VoiceSignal) => void // to forward to the window that is calling
  declined: (from: string, room: string) => void // the friend I am calling refused
}

interface Spot {
  room: string
  chan: string
  screen: boolean // sharing their screen
  mic: MicState | null // microphone or sound off
}

const HEX_KEY = /^[0-9a-f]{64}$/
export const MAX_VOICE = 8 // mesh: everyone sends their audio to everyone, beyond that it gets heavy
const MAX_SIGNAL_SIZE = 20_000 // an SDP is ~2-5 KB: we refuse oversized sends

export const cleanMic = (raw: unknown): MicState | null => (raw === 'muted' || raw === 'deafened' ? raw : null)

const sameSpot = (a: Spot | null | undefined, room: string, chan: string): boolean =>
  !!a && a.room === room && a.chan === chan

export class VoiceManager {
  private host: VoiceHost
  private local: Spot | null = null // the voice channel where I am (only one at a time, like Discord)
  // Connected peer → the channel they say they are in. Stored even if we do not know them as a member (yet): the
  // announcement can arrive before the registry entry that signs them up. Everything that READS it checks the members.
  private remote = new Map<string, Spot>()
  private told = new Set<string>() // peers who know where I am: the ones to tell when I leave, even kicked out

  constructor(host: VoiceHost) {
    this.host = host
  }

  //& State for the UI: channel → keys of the participants (me included)
  participants(room: string): Record<string, string[]> {
    const out: Record<string, string[]> = {}
    if (this.local?.room === room) (out[this.local.chan] ??= []).push(this.host.me())
    for (const [key, spot] of this.present(room)) (out[spot.chan] ??= []).push(key)
    return out
  }

  // Keys of those who share their screen in this room (me included), shown even to members outside the call
  sharing(room: string): string[] {
    const out: string[] = []
    if (this.local?.room === room && this.local.screen) out.push(this.host.me())
    for (const [key, spot] of this.present(room)) if (spot.screen) out.push(key)
    return out
  }

  // Those whose microphone or sound is off in this room (me included), shown even to members outside the call
  mics(room: string): Record<string, MicState> {
    const out: Record<string, MicState> = {}
    if (this.local?.room === room && this.local.mic) out[this.host.me()] = this.local.mic
    for (const [key, spot] of this.present(room)) if (spot.mic) out[key] = spot.mic
    return out
  }

  current(): Spot | null {
    return this.local
  }

  //& Local actions
  join(room: string, chan: string): void {
    if (!this.host.members(room).includes(this.host.me())) throw new Error(t('err.notMember'))
    if (sameSpot(this.local, room, chan)) return
    const present = this.participants(room)[chan] ?? []
    if (present.length >= MAX_VOICE) throw new Error(t('err.voiceFull', { max: MAX_VOICE }))
    this.leave() // we leave the previous channel, if any
    this.local = { room, chan, screen: false, mic: null }
    this.announce(room, chan)
    this.host.changed()
  }

  leave(): void {
    if (!this.local) return
    const { room } = this.local
    this.local = null
    this.announce(room, null)
    this.told.clear()
    this.host.changed()
  }

  // My screen sharing starts / stops: the members see the marker next to my name
  setScreen(on: boolean): void {
    if (!this.local || this.local.screen === on) return
    this.local.screen = on
    this.announce(this.local.room, this.local.chan)
    this.host.changed()
  }

  // My microphone / my sound is turned off or on: same
  setMic(mic: MicState | null): void {
    if (!this.local || this.local.mic === mic) return
    this.local.mic = mic
    this.announce(this.local.room, this.local.chan)
    this.host.changed()
  }

  // Forwards a signaling message to a participant of the same channel
  signal(to: string, room: string, chan: string, data: unknown): void {
    if (!sameSpot(this.local, room, chan) || !sameSpot(this.remote.get(to), room, chan)) return
    if (!this.host.members(room).includes(to)) return
    this.host.send(to, { type: 'voice-signal', room, chan, data })
  }

  // Refuses a call: we tell the people waiting in it (we are not in it ourselves)
  decline(room: string): void {
    if (!this.host.members(room).includes(this.host.me())) return
    for (const [key] of this.present(room)) this.host.send(key, { type: 'voice-decline', room })
  }

  //& Reception
  onControl(from: string, raw: unknown): void {
    const msg = raw as Partial<{ type: string; room: string; chan: string | null; screen: unknown; mic: unknown; data: unknown }>
    if (typeof msg?.room !== 'string' || !HEX_KEY.test(msg.room)) return
    if (msg.type === 'voice-state') {
      if (msg.chan !== null && (typeof msg.chan !== 'string' || msg.chan.length > 64)) return
      // "I left" only counts for the room they were in (one entry per peer: nothing to flood)
      if (msg.chan === null) {
        if (this.remote.get(from)?.room !== msg.room) return
        this.remote.delete(from)
      } else this.remote.set(from, { room: msg.room, chan: msg.chan, screen: msg.screen === true, mic: cleanMic(msg.mic) })
      return this.host.changed()
    }

    // Only room members count: a stranger can neither appear (see present) nor write to us
    const members = this.host.members(msg.room)
    if (!members.includes(from) || !members.includes(this.host.me())) return

    if (msg.type === 'voice-signal') {
      if (typeof msg.chan !== 'string') return
      // We only accept a signal from a participant of the channel we are in too
      if (!sameSpot(this.local, msg.room, msg.chan) || !sameSpot(this.remote.get(from), msg.room, msg.chan)) return
      if (JSON.stringify(msg.data ?? null).length > MAX_SIGNAL_SIZE) return
      this.host.signal({ from, room: msg.room, chan: msg.chan, data: msg.data })
    }

    // Only counts if I am really in that call (waiting for them)
    if (msg.type === 'voice-decline' && this.local?.room === msg.room) this.host.declined(from, msg.room)
  }

  // A peer just connected: we tell them where we are
  onPeerReady(key: string): void {
    if (this.local && this.host.members(this.local.room).includes(key)) this.tell(key)
  }

  // Someone signed up while I am in the call: they were already connected, so no Hello will tell them where I am.
  // (Without this, they saw an empty channel, and could not be heard in it, until the next reconnection.)
  onMembersChanged(): void {
    if (!this.local) return
    for (const key of this.host.members(this.local.room)) if (key !== this.host.me() && !this.told.has(key)) this.tell(key)
  }

  // A peer disconnected: they are no longer in any channel
  onPeerGone(key: string): void {
    this.told.delete(key)
    if (this.remote.delete(key)) this.host.changed()
  }

  //& Internal
  // Members of this room (and only them) who are in one of its channels
  private *present(room: string): Generator<[string, Spot]> {
    const members = new Set(this.host.members(room))
    for (const [key, spot] of this.remote) if (spot.room === room && members.has(key)) yield [key, spot]
  }

  // Tells one peer where I am
  private tell(key: string): void {
    if (this.local && this.host.send(key, { type: 'voice-state', ...this.local })) this.told.add(key)
  }

  // Where I am, to the members; "I left" also goes to those told earlier: once kicked out (or the room left),
  // I no longer know its members, and they would keep seeing me in the call
  private announce(room: string, chan: string | null): void {
    if (chan !== null) {
      for (const key of this.host.members(room)) if (key !== this.host.me()) this.tell(key)
      return
    }
    for (const key of new Set([...this.told, ...this.host.members(room)])) {
      if (key !== this.host.me()) this.host.send(key, { type: 'voice-state', room, chan: null, screen: false })
    }
  }
}
