//* Input area: Enter sends, Shift+Enter inserts a line break (like Discord)
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/Icon'
import { MAX_MESSAGE_LENGTH } from '../../../shared/types'
import type { OnSent } from '@/utils/sendMessage'

// Loaded on first opening: the emoji data is heavy and rarely needed at startup
const EmojiPicker = lazy(() => import('./EmojiPicker'))

interface ComposerProps {
  disabled: boolean
  placeholder: string
  // Text and staged attachments (sent together, like Discord)
  // (onSent: called after each part that left, see utils/sendMessage.ts)
  onSend: (text: string, files: File[], onSent: OnSent) => Promise<void>
  attachable?: boolean // shows the paperclip and accepts pasted / dropped files
}

const MAX_FILES = 5 // staged at once
const COUNT_FROM = MAX_MESSAGE_LENGTH * 0.9 // the character count appears when the limit gets close

export const Composer = ({ disabled, placeholder, onSend, attachable }: ComposerProps) => {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [staged, setStaged] = useState<File[]>([]) // attachments waiting for the message to be sent
  const [stageError, setStageError] = useState('')
  const [dropping, setDropping] = useState(false) // file(s) dragged over the window
  const rootRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const emojiBtnRef = useRef<HTMLButtonElement>(null)
  // A send in progress (YouTube thumbnails downloaded first, a big file copied…): a second Enter would send twice
  const sendingRef = useRef(false)

  // Click outside or Escape closes the picker. "Outside" includes the text input: a click back in it
  // means the user is done picking. The emoji button is left out, its own onClick toggles the picker
  // (closing it here too would reopen it right away).
  useEffect(() => {
    if (!emojiOpen) return
    const onDown = (e: PointerEvent): void => {
      const target = e.target as Node
      if (pickerRef.current?.contains(target) || emojiBtnRef.current?.contains(target)) return
      setEmojiOpen(false)
    }
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') setEmojiOpen(false)
    }
    // Click in another app: the window loses the focus, the picker closes too
    const onBlur = (): void => setEmojiOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', onBlur)
    }
  }, [emojiOpen])

  // The window comes to the foreground → the cursor goes to the input, ready to type.
  // Not if another field has the focus (renaming, modal) or if the user is selecting text:
  // a click that activates the window waits for the button to be released.
  useEffect(() => {
    let pressed = false
    const onDown = (): void => {
      pressed = true
    }
    const onUp = (): void => {
      pressed = false
    }
    const grab = (): void => {
      const el = inputRef.current
      const active = document.activeElement
      if (!el || el.disabled || window.getSelection()?.isCollapsed === false) return
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) return
      if (active?.closest('[role="dialog"]')) return
      el.focus()
    }
    // A short delay: on a click, Windows activates the window before the page receives the pointerdown
    const onFocus = (): void => {
      setTimeout(() => {
        if (pressed) document.addEventListener('pointerup', () => setTimeout(grab), { once: true })
        else grab()
      }, 100)
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    window.addEventListener('focus', onFocus)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Previews of the staged files (an object URL per image, released when the list changes)
  const previews = useMemo(() => staged.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null)), [staged])
  useEffect(() => () => previews.forEach((url) => url && URL.revokeObjectURL(url)), [previews])

  const stage = (files: File[]): void => {
    if (!attachable || disabled || files.length === 0) return
    // No size limit: a big file is read from the disk block by block by the main process (see the preload)
    setStageError(files.some((f) => f.size === 0) ? t('err.fileEmpty') : '')
    const ok = files.filter((f) => f.size > 0)
    setStaged((prev) => [...prev, ...ok].slice(0, MAX_FILES))
    inputRef.current?.focus()
  }

  // File(s) dragged from the desktop: accepted anywhere in the window, not only on the input.
  // Listened on the window: the overlay does not need to cover each part of the view.
  const stageRef = useRef(stage)
  stageRef.current = stage
  const canDrop = !!attachable && !disabled
  useEffect(() => {
    let internal = false // a picture of the conversation being dragged counts as a file too: only taken on the input itself
    const onStart = (): void => {
      internal = true
    }
    const onEnd = (): void => {
      internal = false
    }
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')
    const accepted = (e: DragEvent): boolean =>
      canDrop && !document.querySelector('[role="dialog"]') && (!internal || !!rootRef.current?.contains(e.target as Node))
    const onOver = (e: DragEvent): void => {
      if (!hasFiles(e)) return // dragged text keeps its normal behavior
      e.preventDefault() // without it, the drop is refused (or opens the file)
      const ok = accepted(e)
      e.dataTransfer!.dropEffect = ok ? 'copy' : 'none'
      setDropping(ok)
    }
    // relatedTarget null = the mouse left the window (and not just one element for another)
    const onLeave = (e: DragEvent): void => {
      if (!e.relatedTarget) setDropping(false)
    }
    const onDrop = (e: DragEvent): void => {
      setDropping(false)
      if (!hasFiles(e)) return
      e.preventDefault()
      if (accepted(e)) stageRef.current([...e.dataTransfer!.files])
      internal = false
    }
    document.addEventListener('dragstart', onStart)
    document.addEventListener('dragend', onEnd)
    document.addEventListener('dragover', onOver)
    document.addEventListener('dragleave', onLeave)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragstart', onStart)
      document.removeEventListener('dragend', onEnd)
      document.removeEventListener('dragover', onOver)
      document.removeEventListener('dragleave', onLeave)
      document.removeEventListener('drop', onDrop)
    }
  }, [canDrop])

  const tooLong = text.length > MAX_MESSAGE_LENGTH

  const submit = async (): Promise<void> => {
    if ((!text.trim() && staged.length === 0) || tooLong || sendingRef.current) return
    sendingRef.current = true
    let cleared = false
    try {
      // Removed from the input only once sent: we do not lose a long message. And only what WAS sent:
      // the text typed (or the files added) while a big file was being copied stays there.
      await onSend(text, staged, (file) => {
        if (!cleared) setText((now) => (now.startsWith(text) ? now.slice(text.length) : now))
        cleared = true
        if (file) setStaged((now) => now.filter((f) => f !== file))
      })
    } catch {
      // the error is already displayed by the parent, we just keep the text
    } finally {
      sendingRef.current = false
    }
  }

  // Image pasted from the clipboard
  const pasteFiles = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = [...e.clipboardData.files]
    if (!attachable || disabled || files.length === 0) return
    e.preventDefault() // a pasted picture is staged, not typed
    stage(files)
  }
  const pickFiles = (e: ChangeEvent<HTMLInputElement>): void => {
    stage([...(e.target.files ?? [])])
    e.target.value = '' // the same file can be picked again
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }

  // Inserts the emoji at the cursor (or replaces the selection), then puts the cursor right after it
  const insertEmoji = (emoji: string): void => {
    const el = inputRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    setText(text.slice(0, start) + emoji + text.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  return (
    <div className="composer" ref={rootRef}>
      {dropping &&
        createPortal(
          <div className="drop-zone">
            <Icon name="file" size={32} />
            {t('composer.drop')}
          </div>,
          document.body
        )}
      {emojiOpen && (
        <div className="composer__emoji" ref={pickerRef}>
          <Suspense fallback={null}>
            <EmojiPicker onPick={insertEmoji} />
          </Suspense>
        </div>
      )}
      {staged.length > 0 && (
        <div className="composer__staged">
          {staged.map((file, i) => (
            <div key={`${file.name}-${i}`} className="composer__chip">
              {previews[i] ? <img src={previews[i]!} alt="" /> : <Icon name="file" size={18} />}
              <span className="composer__chip-name" title={file.name}>
                {file.name}
              </span>
              <button
                type="button"
                className="composer__chip-remove"
                title={t('composer.removeFile')}
                onClick={() => setStaged(staged.filter((_, j) => j !== i))}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      {stageError && <p className="composer__error">{stageError}</p>}
      {text.length > COUNT_FROM && (
        <p className={tooLong ? 'composer__error' : 'composer__count'}>
          {t('composer.length', { length: text.length, max: MAX_MESSAGE_LENGTH })}
        </p>
      )}
      <div className="composer__field">
        <textarea
          ref={inputRef}
          className="composer__input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={pasteFiles}
          placeholder={placeholder}
          disabled={disabled}
          rows={Math.min(8, text.split('\n').length)}
        />
        {attachable && (
          <button
            type="button"
            className="composer__attach-btn"
            title={t('composer.attach')}
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 11.5 12.2 19.3a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />
            </svg>
          </button>
        )}
        <button
          ref={emojiBtnRef}
          type="button"
          className="composer__emoji-btn"
          title={t('emoji.button')}
          disabled={disabled}
          onClick={() => setEmojiOpen(!emojiOpen)}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <circle cx="9" cy="10" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="15" cy="10" r="0.9" fill="currentColor" stroke="none" />
            <path d="M7.8 14.2c1.1 1.8 2.5 2.6 4.2 2.6s3.1-.8 4.2-2.6" />
          </svg>
        </button>
        <button
          type="button"
          className="composer__send-btn"
          title={t('composer.send')}
          disabled={disabled || tooLong || (!text.trim() && staged.length === 0)}
          onClick={() => void submit()}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
            <path d="M5 4.5 20 12 5 19.5l2.2-7.5z" />
          </svg>
        </button>
      </div>
      <input ref={fileInputRef} type="file" multiple hidden onChange={pickFiles} />
    </div>
  )
}
