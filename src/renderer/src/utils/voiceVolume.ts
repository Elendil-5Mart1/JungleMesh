//* Per-person listening volumes (0 → 1): their voice and the sound of their shared screen, remembered on this device only
export type VolumeKind = 'voice' | 'screen'
const KEY = (member: string, kind: VolumeKind): string => `voice:${kind === 'screen' ? 'screenVolume' : 'volume'}:${member}`

export const getVoiceVolume = (member: string, kind: VolumeKind = 'voice'): number => {
  try {
    const raw = localStorage.getItem(KEY(member, kind))
    const stored = Number(raw)
    return raw !== null && Number.isFinite(stored) ? Math.min(1, Math.max(0, stored)) : 1
  } catch {
    return 1
  }
}

export const saveVoiceVolume = (member: string, volume: number, kind: VolumeKind = 'voice'): void => {
  try {
    if (volume >= 1) localStorage.removeItem(KEY(member, kind)) // default value: nothing to remember
    else localStorage.setItem(KEY(member, kind), String(volume))
  } catch {
    /* storage unavailable: the volume just won't be remembered */
  }
}
