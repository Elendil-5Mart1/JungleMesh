//* Switching off a flashing taskbar button (Windows)
// Electron's flashFrame(false) sends FLASHW_STOP: on Windows 11 it stops the blinking, but the button
// stays red until the window gets the focus (tested on 2026-11-26, see manual.md). FlashWindow(hwnd, FALSE)
// does give the button its normal look back: we call it after flashFrame(false), through koffi like dwm.ts.
import type { BrowserWindow } from 'electron'

type FlashWindow = (hwnd: bigint, invert: number) => number
let flashWindow: FlashWindow | null | undefined // undefined = not loaded yet, null = unavailable

const load = (): FlashWindow | null => {
  if (flashWindow !== undefined) return flashWindow
  try {
    const koffi = require('koffi') as typeof import('koffi')
    flashWindow = koffi.load('user32.dll').func('int __stdcall FlashWindow(intptr_t hwnd, int bInvert)') as FlashWindow
  } catch (err) {
    console.error('flash: unavailable', err)
    flashWindow = null
  }
  return flashWindow ?? null
}

export const stopFlashing = (win: BrowserWindow): void => {
  win.flashFrame(false) // stops the timer (and is enough on macOS / Linux)
  if (process.platform !== 'win32' || win.isFocused()) return // focused: Windows already cleared it
  const fn = load()
  if (!fn) return
  const handle = win.getNativeWindowHandle() // HWND, as raw bytes
  const hwnd = handle.length === 8 ? handle.readBigInt64LE(0) : BigInt(handle.readInt32LE(0))
  fn(hwnd, 0) // bInvert = FALSE: back to the normal (inactive) look
}
