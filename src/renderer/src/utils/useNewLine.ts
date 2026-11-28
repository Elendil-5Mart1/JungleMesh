//* "New messages" line of a conversation: where it goes, and telling the main process what is on screen
import { useEffect, useRef, useState } from 'react'
import { markKey } from '../../../shared/types'
import { useCoreStore } from '@/stores/useCoreStore'

interface NewLine {
  since: number | null // date of the first message not read yet (null = no line)
  atOpening: boolean // the line was already there when the conversation was opened: the view goes to it
  clear: () => void
}

export const useNewLine = (convId: string, channel = ''): NewLine => {
  const ready = useCoreStore((s) => s.marks !== null)
  const since = useCoreStore((s) => s.marks?.[markKey(convId, channel)]?.since)
  const [line, setLine] = useState<{ since: number; atOpening: boolean } | null>(null)
  const current = useRef(false) // the line comes from messages still unread: an older one arriving late moves it up
  const opened = useRef(false)

  // The messages become read as soon as the window has the focus, but the line stays: it moves at the next
  // unread messages, and goes away when I write or leave the conversation.
  useEffect(() => {
    if (!ready) return
    const atOpening = !opened.current
    opened.current = true
    const same = current.current
    current.current = since !== undefined
    if (since === undefined) return
    setLine((prev) => (same && prev ? { ...prev, since: Math.min(prev.since, since) } : { since, atOpening }))
  }, [ready, since])

  // After the effect above, and only once the marks are known: what we say here is on screen counts as read
  useEffect(() => {
    if (!ready) return
    void window.api.setViewing(channel)
    return () => void window.api.setViewing(null)
  }, [ready, convId, channel])

  return { since: line?.since ?? null, atOpening: line?.atOpening ?? false, clear: () => setLine(null) }
}
