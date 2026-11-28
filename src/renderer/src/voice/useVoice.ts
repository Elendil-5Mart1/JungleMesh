//* React hook: links a room to its voice call (only one channel at a time in a window)
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCoreStore } from '@/stores/useCoreStore'
import { cleanError } from '@/utils/errors'
import { VoiceSession, type ScreenProfile, type VoiceStatus } from './VoiceSession'

export const useVoice = (roomKey: string, myKey: string | undefined, voice: Record<string, string[]> | undefined) => {
  const sessionRef = useRef<VoiceSession | null>(null)
  const [activeChan, setActiveChan] = useState<string | null>(null)
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const [error, setError] = useState('')

  const stop = useCallback((): void => {
    const session = sessionRef.current
    if (!session) return
    sessionRef.current = null
    session.stop()
    setActiveChan(null)
    setStatus(null)
    void window.api.voiceLeave(session.roomKey, session.chanId).catch(() => {})
  }, [])

  // `camera`: video call, the camera is turned on as soon as the call is live
  const join = useCallback(
    async (chanId: string, camera = false): Promise<void> => {
      if (!myKey) return
      if (sessionRef.current?.chanId === chanId) return
      stop()
      setError('')
      // Audio settings are read when joining (microphone, output, noise reduction)
      const settings = useCoreStore.getState().settings
      if (!settings) return
      const session = new VoiceSession(roomKey, chanId, myKey, settings, (s) => {
        if (sessionRef.current === session) setStatus(s)
      })
      sessionRef.current = session
      // Dev only: the call can be inspected from DevTools / CDP (window.voiceSession)
      if (import.meta.env.DEV) Object.assign(window, { voiceSession: session })
      setActiveChan(chanId)
      try {
        await session.start()
      } catch (err) {
        if (sessionRef.current !== session) return // already replaced or hung up: its error no longer matters
        sessionRef.current = null
        session.stop()
        setActiveChan(null)
        setStatus(null)
        setError(cleanError(err))
        return
      }
      if (sessionRef.current !== session) return // hung up while the microphone was starting
      // Camera refused or busy: the call goes on as a voice call, with the error displayed
      if (camera) await session.setCamera(true).catch((err) => setError(cleanError(err)))
    },
    [roomKey, myKey, stop]
  )

  // Camera on / off (a refusal or a busy camera is displayed like the other call errors)
  const toggleCamera = useCallback(async (): Promise<void> => {
    const session = sessionRef.current
    if (!session) return
    try {
      setError('')
      await session.setCamera(!status?.camera)
    } catch (err) {
      setError(cleanError(err))
    }
  }, [status?.camera])

  // Screen sharing (source picked in ScreenPicker); calling it while sharing switches source / quality
  const startScreen = useCallback(async (sourceId: string, profile: ScreenProfile, audio: boolean): Promise<void> => {
    try {
      setError('')
      await sessionRef.current?.startScreen(sourceId, profile, audio)
    } catch (err) {
      setError(cleanError(err))
    }
  }, [])
  const stopScreen = useCallback((): void => sessionRef.current?.stopScreen(), [])
  const watchScreen = useCallback((key: string, on: boolean): void => sessionRef.current?.watchScreen(key, on), [])

  // "Join stream" (right click or double click on the sharer): joins their channel if needed, then watches.
  // `join` creates the session before its first await: it is already there on the next line.
  const joinStream = useCallback(
    (chanId: string, key: string): void => {
      void join(chanId)
      sessionRef.current?.requestWatch(key)
    },
    [join]
  )

  // WebRTC signals received from the core → to the current call
  useEffect(() => {
    return window.api.onVoiceSignal((signal) => void sessionRef.current?.handleSignal(signal))
  }, [])

  // The channel's participant list changes → we open / close the connections
  const participants = activeChan ? voice?.[activeChan] : undefined
  const participantsKey = participants?.join(',') ?? ''
  useEffect(() => {
    if (!sessionRef.current || !participants) return
    sessionRef.current.sync(participants)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantsKey])

  // Call cut by the core (another voice window, room left…): I WAS in the list, and I am no longer.
  // "Was" matters: the core's state arrives a moment after voiceJoin resolves (it is batched), so right
  // after joining the list does not contain me yet; hanging up then killed every call at once.
  const listed = useRef(false)
  useEffect(() => {
    if (status?.phase !== 'live' || !myKey) {
      listed.current = false
      return
    }
    const inList = !!participants?.includes(myKey)
    if (inList) listed.current = true
    else if (listed.current) stop()
  }, [status?.phase, participantsKey, myKey, participants, stop])

  // Window closing: we hang up
  useEffect(() => stop, [stop])

  return { activeChan, status, error, join, leave: stop, toggleCamera, startScreen, stopScreen, watchScreen, joinStream, session: sessionRef }
}
