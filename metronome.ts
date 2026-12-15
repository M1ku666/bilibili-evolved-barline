/**
 * 「音乐小节线」组件 —— Web Audio 节拍器。
 *
 * 播放时跟随视频时钟，预备拍用 Web Audio 按播放倍率安排。
 */

import { BarConfig, TimeSignatureSegment, nextBeatAt, segmentBeatDuration } from './config'

export class Metronome {
  private ctx: AudioContext | null = null
  private rafId = 0
  private nextBeatTime = 0
  private nextBeatIsBar = false
  private video: HTMLVideoElement | null = null
  private cfg: BarConfig | null = null
  private muted = false
  private volume = 1
  private countInMaxVolume = true
  private loopRunning = false
  private countInTimerIds: number[] = []
  private countInOscs: OscillatorNode[] = []
  private seekedHandler = () => this.resync(true)

  setVideo(video: HTMLVideoElement | null) {
    if (this.video) {
      this.video.removeEventListener('seeked', this.seekedHandler)
    }
    this.cancelCountIn()
    this.video = video
    if (video) {
      video.addEventListener('seeked', this.seekedHandler)
    }
    this.resync()
    this.ensureLoop()
  }

  setConfig(cfg: BarConfig | null) {
    this.cfg = cfg
    if (!cfg) {
      this.stopLoop()
      return
    }
    this.resync(this.video?.paused)
    this.ensureLoop()
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (muted) {
      this.stopLoop()
    } else {
      this.ensureLoop()
    }
  }

  setVolume(volume: number) {
    this.volume = Math.min(1, Math.max(0, volume))
  }

  /** 预备拍是否固定用最大音量（忽略静音/音量设置）。 */
  setCountInMaxVolume(value: boolean) {
    this.countInMaxVolume = Boolean(value)
  }

  /** 未静音时保证打拍循环在运行。 */
  private ensureLoop() {
    if (this.muted || !this.video || !this.cfg) {
      return
    }
    this.ensureContext()
    this.startLoop()
  }

  private ensureContext() {
    if (!this.ctx) {
      const AC =
        (
          window as unknown as {
            AudioContext?: typeof AudioContext
            webkitAudioContext?: typeof AudioContext
          }
        ).AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (AC) {
        this.ctx = new AC()
      }
    }
    if (this.ctx?.state === 'suspended') {
      this.ctx.resume().catch(none)
    }
  }

  /** 依据当前视频时间重算下一拍。 */
  resync(includeBoundary = false) {
    if (!this.video || !this.cfg) {
      return
    }
    // 回到拍点时保留当前这一拍，普通推进只取下一拍。
    const next = nextBeatAt(this.cfg, this.video.currentTime - (includeBoundary ? 0.001 : 0))
    if (next) {
      this.nextBeatTime = next.time
      this.nextBeatIsBar = next.isBar
    }
  }

  private startLoop() {
    if (this.loopRunning) {
      return
    }
    this.loopRunning = true
    this.resync(this.video?.paused || this.video?.currentTime === 0)
    const loop = () => {
      if (!this.loopRunning) {
        return
      }
      const { video } = this
      if (video && this.cfg && !video.paused && !video.ended && !video.seeking) {
        const t = video.currentTime
        if (this.nextBeatTime <= t) {
          // 掉帧后已过时的拍不再挤在同一帧补发。
          if (t - this.nextBeatTime < 0.1 * (video.playbackRate || 1)) {
            this.playClick(this.nextBeatIsBar)
          }
          this.resync()
        }
      }
      this.rafId = window.requestAnimationFrame(loop)
    }
    this.rafId = window.requestAnimationFrame(loop)
  }

  private stopLoop() {
    this.loopRunning = false
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = 0
    }
  }

  /**
   * 播放一个点击。
   * @param maxVolume 是否固定用最大音量（预备拍按设置决定），为真时忽略静音/音量设置。
   */
  private scheduleClick(
    accent: boolean,
    delaySeconds: number,
    maxVolume = false,
  ): OscillatorNode | null {
    if (!this.ctx || this.ctx.state !== 'running') {
      return null
    }
    if (!maxVolume && (this.muted || this.volume <= 0.001)) {
      return null
    }
    const { ctx } = this
    const t0 = ctx.currentTime + delaySeconds
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'square'
    osc.frequency.value = accent ? 1760 : 1320
    const peak = (accent ? 3.6 : 2.4) * (maxVolume ? 1 : this.volume)
    gain.gain.setValueAtTime(0.0001, t0)
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.002)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(t0)
    osc.stop(t0 + 0.06)
    return osc
  }

  private playClick(accent: boolean) {
    this.scheduleClick(accent, 0)
  }

  /**
   * 打一小节的预备拍（负号倒计时）：每拍通过 onCountBeat 回调（-count ... -1），
   * 结束后回调 onComplete。调用 cancelCountIn 可中途停止。
   */
  countIn(
    segment: TimeSignatureSegment,
    onCountBeat: (beat: number) => void,
    onComplete: () => void,
  ) {
    this.ensureContext()
    this.cancelCountIn()
    if (!this.ctx) {
      onComplete()
      return
    }
    const beat = segmentBeatDuration(segment) / (this.video?.playbackRate || 1)
    const count = segment.numerator
    for (let i = 0; i < count; i += 1) {
      // 预备拍默认固定用最大音量；关闭该选项后跟随节拍器音量与静音状态。
      const osc = this.scheduleClick(i === 0, i * beat, this.countInMaxVolume)
      if (osc) {
        this.countInOscs.push(osc)
      }
      const display = -(count - i)
      if (i === 0) {
        onCountBeat(display)
      } else {
        const timerId = window.setTimeout(() => onCountBeat(display), i * beat * 1000)
        this.countInTimerIds.push(timerId)
      }
    }
    const doneId = window.setTimeout(() => {
      this.countInTimerIds = []
      this.countInOscs = []
      this.resync(true)
      onComplete()
    }, count * beat * 1000)
    this.countInTimerIds.push(doneId)
  }

  /** 停止预备拍（清除尚未触发的点击与定时器）。 */
  cancelCountIn() {
    for (const id of this.countInTimerIds) {
      window.clearTimeout(id)
    }
    this.countInTimerIds = []
    for (const osc of this.countInOscs) {
      try {
        osc.stop()
      } catch {
        // 已经停止的节点会抛异常，忽略。
      }
    }
    this.countInOscs = []
  }

  dispose() {
    this.stopLoop()
    this.cancelCountIn()
    this.muted = true
    if (this.video) {
      this.video.removeEventListener('seeked', this.seekedHandler)
    }
    this.video = null
    this.ctx?.close().catch(none)
    this.ctx = null
  }
}
