//* Marker of someone whose microphone or sound is off in a call
import { useTranslation } from 'react-i18next'
import type { MicState } from '../../../shared/types'
import { Icon } from '@/components/Icon'

export const MicTag = ({ state, size = 14 }: { state?: MicState; size?: number }) => {
  const { t } = useTranslation()
  if (!state) return null
  return (
    <span className="mic-tag" title={t(state === 'deafened' ? 'room.isDeafened' : 'room.isMuted')}>
      <Icon name={state === 'deafened' ? 'headphonesOff' : 'micOff'} size={size} />
    </span>
  )
}
