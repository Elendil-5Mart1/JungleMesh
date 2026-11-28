//* "Voice and audio" tab: choice of microphone and output, WebRTC settings, microphone test
import { useEffect, useRef, useState } from 'react'
import type { AppSettings } from '../../../shared/types'
import { useTranslation } from 'react-i18next'
import { Toggle } from '@/components/Toggle'
import { VideoTile } from '@/components/VideoTile'

interface Props {
  settings: AppSettings
  onChange: (patch: Partial<AppSettings>) => void
}

export const AudioSettings = ({ settings, onChange }: Props) => {
  const { t } = useTranslation()
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([])
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([])
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState(0) // 0 to 1, for the level bar
  const stopTest = useRef<(() => void) | null>(null)
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [preview, setPreview] = useState<MediaStream | null>(null) // camera preview in progress

  const listDevices = async (): Promise<void> => {
    const devices = await navigator.mediaDevices.enumerateDevices()
    setInputs(devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'))
    setOutputs(devices.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications'))
    setCameras(devices.filter((d) => d.kind === 'videoinput'))
  }

  // Device names stay empty until the microphone has been allowed once:
  // we open it for a second, just to get the permission, then close it again.
  // (Not done for the camera: its light would blink on every visit. Its names appear after the first preview.)
  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
        probe.getTracks().forEach((track) => track.stop())
      } catch {
        setError(t('audio.micDenied'))
      }
      await listDevices()
    }
    void load()
    // Headset plugged in / unplugged while the tab is open: the lists follow
    const onDeviceChange = (): void => void listDevices()
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange)
      stopTest.current?.()
    }
  }, [])

  // Still on this tab? The camera or the microphone can take a second to open: if the tab was left meanwhile,
  // they are closed at once (nothing would ever do it afterwards)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // The preview is released when leaving the tab (the camera light turns off)
  useEffect(() => () => preview?.getTracks().forEach((track) => track.stop()), [preview])

  // Camera preview: same camera and resolution as in a call
  const togglePreview = async (): Promise<void> => {
    if (preview) return setPreview(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: settings.camId ? { exact: settings.camId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } }
      })
      if (!mounted.current) return stream.getTracks().forEach((track) => track.stop())
      setPreview(stream)
      setError('')
      await listDevices() // the names are readable now
    } catch {
      setError(t('voice.camFailed'))
    }
  }

  // Another camera chosen during the preview: we restart it on the new one
  const changeCamera = (camId: string): void => {
    onChange({ camId })
    setPreview(null)
  }

  // Microphone test: same settings as in a call, the bar moves when you talk
  const toggleTest = async (): Promise<void> => {
    if (testing) return stopTest.current?.()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: settings.micId ? { exact: settings.micId } : undefined,
          echoCancellation: settings.echoCancellation,
          noiseSuppression: settings.noiseSuppression,
          autoGainControl: settings.autoGainControl
        }
      })
      if (!mounted.current) return stream.getTracks().forEach((track) => track.stop())
      stopTest.current?.() // two quick clicks: only one test
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(analyser)
      const data = new Uint8Array(analyser.fftSize)
      const timer = setInterval(() => {
        analyser.getByteTimeDomainData(data)
        let peak = 0
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128)
        setLevel(Math.min(1, peak * 2))
      }, 60)
      stopTest.current = () => {
        clearInterval(timer)
        stream.getTracks().forEach((track) => track.stop())
        void ctx.close()
        stopTest.current = null
        setTesting(false)
        setLevel(0)
      }
      setTesting(true)
      setError('')
    } catch {
      setError(t('audio.micFailed'))
    }
  }

  return (
    <section>
      <h2>{t('settings.tabs.audio')}</h2>
      {error && <p className="home__error">{error}</p>}

      <div className="settings__field">
        <span>{t('audio.mic')}</span>
        <select value={settings.micId} onChange={(e) => onChange({ micId: e.target.value })}>
          <option value="">{t('audio.defaultMic')}</option>
          {inputs.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || t('audio.mic')}
            </option>
          ))}
        </select>
      </div>

      <div className="settings__field">
        <span>{t('audio.output')}</span>
        <select value={settings.speakerId} onChange={(e) => onChange({ speakerId: e.target.value })}>
          <option value="">{t('audio.defaultOutput')}</option>
          {outputs.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || t('audio.outputFallback')}
            </option>
          ))}
        </select>
      </div>

      <div className="settings__field">
        <span>{t('audio.test')}</span>
        <div className="settings__row">
          <button type="button" className="settings__button" onClick={() => void toggleTest()}>
            {testing ? t('audio.stopTest') : t('audio.startTest')}
          </button>
          <div className="meter" aria-hidden>
            <div className="meter__fill" style={{ width: `${level * 100}%` }} />
          </div>
        </div>
      </div>

      <div className="settings__field">
        <span>{t('audio.camera')}</span>
        <select value={settings.camId} onChange={(e) => changeCamera(e.target.value)}>
          <option value="">{t('audio.defaultCamera')}</option>
          {cameras.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || t('audio.cameraFallback', { n: i + 1 })}
            </option>
          ))}
        </select>
      </div>

      <div className="settings__field">
        <span>{t('audio.cameraTest')}</span>
        <div className="settings__row">
          <button type="button" className="settings__button" onClick={() => void togglePreview()}>
            {preview ? t('audio.stopCamTest') : t('audio.startCamTest')}
          </button>
        </div>
        {preview && (
          <div className="settings__preview">
            <VideoTile stream={preview} name="" mirror={settings.mirrorCamera} />
          </div>
        )}
      </div>
      <Toggle
        checked={settings.mirrorCamera}
        onChange={(mirrorCamera) => onChange({ mirrorCamera })}
        label={t('audio.mirror')}
        hint={t('audio.mirrorHint')}
      />

      <h3>{t('audio.processing')}</h3>
      <p className="settings__hint">
        {t('audio.processingHint')}
      </p>
      <Toggle
        checked={settings.noiseSuppression}
        onChange={(noiseSuppression) => onChange({ noiseSuppression })}
        label={t('audio.noise')}
        hint={t('audio.noiseHint')}
      />
      <Toggle
        checked={settings.echoCancellation}
        onChange={(echoCancellation) => onChange({ echoCancellation })}
        label={t('audio.echo')}
        hint={t('audio.echoHint')}
      />
      <Toggle
        checked={settings.autoGainControl}
        onChange={(autoGainControl) => onChange({ autoGainControl })}
        label={t('audio.gain')}
        hint={t('audio.gainHint')}
      />
    </section>
  )
}
