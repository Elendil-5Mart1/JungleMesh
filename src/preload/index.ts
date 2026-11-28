//* Preload: exposes a limited API to React (window.api), and nothing else from Node
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AppSettings, ChatApi, ChatMessage, CoreState, UnreadCounts, UnreadMarks, VoiceSignal } from '../shared/types'
import type { Annotation } from '../shared/annotations'

const MAX_INLINE_SIZE = 25 * 1024 * 1024 // same as journal.ts: what may travel as bytes (a file without a path)

const api: ChatApi = {
  getState: () => ipcRenderer.invoke('core:getState'),
  setName: (name) => ipcRenderer.invoke('core:setName', name),
  setCustomStatus: (text) => ipcRenderer.invoke('core:setCustomStatus', text),
  setAvatar: (avatar) => ipcRenderer.invoke('core:setAvatar', avatar),
  addFriend: (code, nickname) => ipcRenderer.invoke('friends:add', code, nickname),
  acceptRequest: (key) => ipcRenderer.invoke('friends:accept', key),
  declineRequest: (key) => ipcRenderer.invoke('friends:decline', key),
  getHistory: (key) => ipcRenderer.invoke('chat:history', key),
  send: (key, text, channel) => ipcRenderer.invoke('chat:send', key, text, channel),
  createRoom: (name) => ipcRenderer.invoke('rooms:create', name),
  setRoomAvatar: (room, avatar) => ipcRenderer.invoke('rooms:setAvatar', room, avatar),
  createChannel: (room, name, kind) => ipcRenderer.invoke('rooms:createChannel', room, name, kind),
  renameRoom: (room, name) => ipcRenderer.invoke('rooms:rename', room, name),
  renameChannel: (room, id, name) => ipcRenderer.invoke('rooms:renameChannel', room, id, name),
  deleteChannel: (room, id) => ipcRenderer.invoke('rooms:deleteChannel', room, id),
  kickFromRoom: (room, member) => ipcRenderer.invoke('rooms:kick', room, member),
  leaveRoom: (room) => ipcRenderer.invoke('rooms:leave', room),
  deleteRoom: (room) => ipcRenderer.invoke('rooms:delete', room),
  removeFriend: (key) => ipcRenderer.invoke('friends:remove', key),
  unblock: (key) => ipcRenderer.invoke('friends:unblock', key),
  inviteToRoom: (room, friend) => ipcRenderer.invoke('rooms:invite', room, friend),
  acceptRoomInvite: (room) => ipcRenderer.invoke('rooms:accept', room),
  declineRoomInvite: (room) => ipcRenderer.invoke('rooms:decline', room),
  openChat: (key) => ipcRenderer.invoke('window:openChat', key),
  openRoom: (key) => ipcRenderer.invoke('window:openRoom', key),
  toggleChat: (key) => ipcRenderer.invoke('window:toggleChat', key),
  toggleRoom: (key) => ipcRenderer.invoke('window:toggleRoom', key),
  getVisibleWindows: () => ipcRenderer.invoke('windows:visible'),
  getUnread: () => ipcRenderer.invoke('unread:get'),
  markRead: (key, channel) => ipcRenderer.invoke('unread:markRead', key, channel),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  openSettings: () => ipcRenderer.invoke('window:openSettings'),
  resetData: (mode) => ipcRenderer.invoke('data:reset', mode),
  exportBackup: (passphrase) => ipcRenderer.invoke('backup:export', passphrase),
  importBackup: (passphrase) => ipcRenderer.invoke('backup:import', passphrase),
  onSettings: (cb) => {
    const listener = (_e: IpcRendererEvent, settings: AppSettings): void => cb(settings)
    ipcRenderer.on('settings:changed', listener)
    return () => ipcRenderer.removeListener('settings:changed', listener)
  },

  // Subscriptions: return an unsubscribe function (handy in a useEffect)
  onState: (cb) => {
    const listener = (_e: IpcRendererEvent, state: CoreState): void => cb(state)
    ipcRenderer.on('core:state', listener)
    return () => ipcRenderer.removeListener('core:state', listener)
  },
  onMessage: (cb) => {
    const listener = (_e: IpcRendererEvent, key: string, msg: ChatMessage): void => cb(key, msg)
    ipcRenderer.on('chat:message', listener)
    return () => ipcRenderer.removeListener('chat:message', listener)
  },
  onVisibleWindows: (cb) => {
    const listener = (_e: IpcRendererEvent, ids: string[]): void => cb(ids)
    ipcRenderer.on('windows:visible', listener)
    return () => ipcRenderer.removeListener('windows:visible', listener)
  },
  onUnread: (cb) => {
    const listener = (_e: IpcRendererEvent, unread: UnreadCounts): void => cb(unread)
    ipcRenderer.on('unread:changed', listener)
    return () => ipcRenderer.removeListener('unread:changed', listener)
  },
  getUnreadMarks: () => ipcRenderer.invoke('unread:marks'),
  onUnreadMarks: (cb) => {
    const listener = (_e: IpcRendererEvent, marks: UnreadMarks): void => cb(marks)
    ipcRenderer.on('unread:marks', listener)
    return () => ipcRenderer.removeListener('unread:marks', listener)
  },
  setViewing: (channel) => ipcRenderer.invoke('unread:viewing', channel),
  onOpenChannel: (cb) => {
    const listener = (_e: IpcRendererEvent, channel: string): void => cb(channel)
    ipcRenderer.on('room:channel', listener)
    return () => ipcRenderer.removeListener('room:channel', listener)
  },
  onNotifySound: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('notify:sound', listener)
    return () => ipcRenderer.removeListener('notify:sound', listener)
  },
  onNotifyRing: (cb) => {
    const listener = (_e: IpcRendererEvent, on: boolean): void => cb(on)
    ipcRenderer.on('notify:ring', listener)
    return () => ipcRenderer.removeListener('notify:ring', listener)
  },
  pickSound: (kind) => ipcRenderer.invoke('sound:pick', kind),
  resetSound: (kind) => ipcRenderer.invoke('sound:reset', kind),
  getSound: (kind) => ipcRenderer.invoke('sound:get', kind),
  callAccept: (key) => ipcRenderer.invoke('call:accept', key),
  callDecline: (key) => ipcRenderer.invoke('call:decline', key),
  callTakeAutoJoin: (key) => ipcRenderer.invoke('call:takeAutoJoin', key),
  onCallAutoJoin: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('call:autojoin', listener)
    return () => ipcRenderer.removeListener('call:autojoin', listener)
  },
  onCallDeclined: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('call:declined', listener)
    return () => ipcRenderer.removeListener('call:declined', listener)
  },
  getPendingInvite: () => ipcRenderer.invoke('invite:pending'),
  clearPendingInvite: () => ipcRenderer.invoke('invite:clear'),
  onInviteLink: (cb) => {
    const listener = (_e: IpcRendererEvent, code: string): void => cb(code)
    ipcRenderer.on('invite:link', listener)
    return () => ipcRenderer.removeListener('invite:link', listener)
  },
  windowMinimize: () => ipcRenderer.send('win:minimize'),
  windowClose: () => ipcRenderer.send('win:close'),
  windowResizeStart: () => ipcRenderer.send('win:resizeStart'),
  windowResize: (edge, dx, dy) => ipcRenderer.send('win:resize', edge, dx, dy),
  // A file from the disk (picked or dropped) goes as its path, whatever its size: the main process reads it block by
  // block. The page only hands a File: it never sees the path, and cannot make up one to send another file of the disk.
  // Without a path (picture pasted from the clipboard), the bytes go, under MAX_INLINE_SIZE.
  sendFile: async (convId, file, channel, text) => {
    const path = webUtils.getPathForFile(file)
    if (path) return ipcRenderer.invoke('files:sendPath', convId, file.name, path, channel, text)
    const bytes = file.size > MAX_INLINE_SIZE ? null : new Uint8Array(await file.arrayBuffer()) // null: refused (translated) by main
    return ipcRenderer.invoke('files:sendBytes', convId, file.name, bytes, channel, text)
  },
  setRoomImageTtl: (room, hours) => ipcRenderer.invoke('rooms:setImageTtl', room, hours),
  onFileProgress: (cb) => {
    const listener = (_e: IpcRendererEvent, key: string, done: number, total: number): void => cb(key, done, total)
    ipcRenderer.on('files:progress', listener)
    return () => ipcRenderer.removeListener('files:progress', listener)
  },
  deleteMessage: (convId, id) => ipcRenderer.invoke('chat:delete', convId, id),
  onMessageDeleted: (cb) => {
    const listener = (_e: IpcRendererEvent, convId: string, id: string, author: string): void => cb(convId, id, author)
    ipcRenderer.on('chat:deleted', listener)
    return () => ipcRenderer.removeListener('chat:deleted', listener)
  },
  editMessage: (convId, id, text) => ipcRenderer.invoke('chat:edit', convId, id, text),
  react: (convId, id, to, emoji, on) => ipcRenderer.invoke('chat:react', convId, id, to, emoji, on),
  onMessageAnnotated: (cb) => {
    const listener = (_e: IpcRendererEvent, convId: string, annotation: Annotation): void => cb(convId, annotation)
    ipcRenderer.on('chat:annotated', listener)
    return () => ipcRenderer.removeListener('chat:annotated', listener)
  },
  getImage: (coreKey) => ipcRenderer.invoke('files:image', coreKey),
  getAudio: (coreKey) => ipcRenderer.invoke('files:audio', coreKey),
  saveFile: (convId, coreKey, name) => ipcRenderer.invoke('files:save', convId, coreKey, name),
  voiceJoin: (room, chan) => ipcRenderer.invoke('voice:join', room, chan),
  voiceLeave: (room, chan) => ipcRenderer.invoke('voice:leave', room, chan),
  voiceScreen: (on) => ipcRenderer.invoke('voice:screen', on),
  voiceMic: (state) => ipcRenderer.invoke('voice:mic', state),
  voiceSignal: (to, room, chan, data) => ipcRenderer.invoke('voice:signal', to, room, chan, data),
  screenSources: () => ipcRenderer.invoke('screen:sources'),
  screenChoose: (sourceId, audio) => ipcRenderer.invoke('screen:choose', sourceId, audio),
  onVoiceSignal: (cb) => {
    const listener = (_e: IpcRendererEvent, signal: VoiceSignal): void => cb(signal)
    ipcRenderer.on('voice:signal', listener)
    return () => ipcRenderer.removeListener('voice:signal', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
