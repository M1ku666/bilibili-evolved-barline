<template>
  <div class="barline-editor">
    <div class="barline-hint">共 {{ segments.length }} 段 · 点击表头批量修改</div>
    <div class="barline-table-wrap">
      <table class="barline-table">
        <thead>
          <tr>
            <th>序号</th>
            <th class="barline-col-edit" title="点击整列修改" @click="batchEdit('bpm')">BPM</th>
            <th class="barline-col-edit" title="点击整列修改" @click="batchEdit('numerator')">
              拍号分子
            </th>
            <th class="barline-col-edit" title="点击整列修改" @click="batchEdit('denominator')">
              拍号分母
            </th>
            <th>生效小节</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(segment, index) in segments" :key="index">
            <td>{{ index + 1 }}</td>
            <td>
              <input
                type="number"
                :min="BPM_MIN"
                :max="BPM_MAX"
                step="any"
                :value="segment.bpm"
                @change="onBpmChange(index, $event)"
              />
            </td>
            <td>
              <input
                type="number"
                :min="NUMERATOR_MIN"
                :max="NUMERATOR_MAX"
                step="1"
                :value="segment.numerator"
                @change="onNumeratorChange(index, $event)"
              />
            </td>
            <td>
              <input
                type="text"
                inputmode="numeric"
                :value="segment.denominator"
                @change="onDenominatorChange(index, $event)"
              />
            </td>
            <td>
              <div v-if="index === 0" class="barline-firstbeat">
                <label for="barline-start">第一拍时间</label>
                <input
                  id="barline-start"
                  type="text"
                  :value="formatTime(segment.firstBeatTime ?? 0)"
                  placeholder="m:ss.mmm"
                  @change="onFirstBeatChange($event)"
                />
                <span class="barline-firstbeat-btns">
                  <button
                    type="button"
                    title="往前一拍"
                    aria-label="首拍提前一拍"
                    @click="nudgeFirstBeat(-segmentBeatDuration(segments[0]))"
                  >
                    ◀
                  </button>
                  <button
                    type="button"
                    title="往后一拍"
                    aria-label="首拍延后一拍"
                    @click="nudgeFirstBeat(segmentBeatDuration(segments[0]))"
                  >
                    ▶
                  </button>
                </span>
              </div>
              <input
                v-else
                type="number"
                :aria-label="`第${index + 1}段生效小节`"
                :min="(segments[index - 1].startBar ?? 1) + 1"
                step="1"
                :value="segment.startBar ?? 2"
                @change="onStartBarChange(index, $event)"
              />
            </td>
            <td class="barline-tap-slot">
              <button
                v-if="index !== 0"
                class="barline-seg-remove2"
                title="删除"
                @click="removeSegment(index)"
              >
                ✕
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="barline-nudge" role="group" aria-label="首拍时间微调">
      <button
        v-for="ms in [-50, -10, 10, 50]"
        :key="ms"
        type="button"
        :aria-label="`首拍${ms < 0 ? '提前' : '延后'}${Math.abs(ms)}毫秒`"
        @click="nudgeFirstBeat(ms / 1000)"
      >
        {{ ms > 0 ? '+' : '' }}{{ ms }} ms
      </button>
    </div>
    <div class="barline-add-row">
      <button type="button" @click="addSegment">新增段落</button>
    </div>

    <div class="barline-tapbar">
      <button
        class="barline-tapbar-btn"
        title="跟随每个节拍点击，显示四分音符 BPM"
        type="button"
        :disabled="videoPaused"
        @click="tap()"
      >
        打拍子
      </button>
      <span class="barline-tap-value" :class="{ active: tapValue }">
        {{ videoPaused ? '请先播放视频' : tapValue ? `${tapValue}` : '—' }}
      </span>
      <span class="barline-tapbar-col">
        <span class="barline-tapbar-group">
          <button type="button" :disabled="!tapValue" @click="copyTapBpm">
            {{ copied ? '已复制' : '复制' }}
          </button>
        </span>
        <span class="barline-tapbar-group">
          <button type="button" @click="clearTap">清空</button>
        </span>
      </span>
      <span class="barline-tapbar-col">
        <label class="barline-tapbar-check">
          <input v-model="snapFirstBeat" type="checkbox" />第一拍位置吸附到拍子
        </label>
        <label class="barline-tapbar-check">
          <input v-model="tempMetronomeOff" type="checkbox" />临时关闭节拍器
        </label>
      </span>
    </div>

    <div class="barline-actions">
      <button v-if="!saved" type="button" @click="applyDraft">保存当前配置</button>
      <button v-if="saved" type="button" class="danger" @click="deleteAll">删除配置</button>
      <button type="button" @click="cancel">关闭</button>
    </div>
  </div>
</template>

<script lang="ts">
import {
  BarConfig,
  BPM_MAX,
  BPM_MIN,
  DEFAULT_SEGMENT,
  DENOMINATORS,
  NUMERATOR_MAX,
  NUMERATOR_MIN,
  TimeSignatureSegment,
  clamp,
  formatTime,
  locateBar,
  normalizeConfig,
  parseTime,
  segmentBeatDuration,
} from './config'

export default Vue.extend({
  name: 'BarLineEditor',
  props: {
    video: { type: Object, required: true },
    initial: { type: Object, required: true },
    hasConfig: { type: Boolean, default: false },
    onDelete: { type: Function, required: true },
    onPreview: { type: Function, required: true },
    onTempMute: { type: Function, required: true },
  },
  data() {
    const normalized = normalizeConfig(this.initial as BarConfig)
    return {
      segments: normalized.segments.map(s => ({ ...s })) as TimeSignatureSegment[],
      metronomeMuted: normalized.metronomeMuted,
      metronomeVolume: normalized.metronomeVolume,
      tapTimes: [] as number[],
      tapAnchor: 0,
      tapValue: 0,
      copied: false,
      saved: this.hasConfig,
      snapFirstBeat: false,
      tempMetronomeOff: false,
      videoPaused: true,
      videoListeners: null as ((this: HTMLVideoElement, ev: Event) => void) | null,
      BPM_MIN,
      BPM_MAX,
      NUMERATOR_MIN,
      NUMERATOR_MAX,
      DENOMINATORS,
    }
  },
  computed: {
    draft(): BarConfig {
      return normalizeConfig({
        segments: this.segments,
        metronomeMuted: this.metronomeMuted,
        metronomeVolume: this.metronomeVolume,
      })
    },
  },
  watch: {
    segments: {
      deep: true,
      handler() {
        this.applyDraft()
      },
    },
    tempMetronomeOff(value: boolean) {
      // 仅实时静音/恢复，不写入配置。
      this.onTempMute(value)
    },
  },
  mounted() {
    document.addEventListener('keydown', this.onKeydown, true)
    const video = this.video as HTMLVideoElement
    this.videoPaused = video.paused
    const update = () => {
      this.videoPaused = video.paused
    }
    video.addEventListener('play', update)
    video.addEventListener('pause', update)
    this.videoListeners = update
    video.addEventListener('seeking', this.clearTap)
  },
  beforeDestroy() {
    document.removeEventListener('keydown', this.onKeydown, true)
    const video = this.video as HTMLVideoElement
    video.removeEventListener('seeking', this.clearTap)
    if (this.videoListeners) {
      video.removeEventListener('play', this.videoListeners)
      video.removeEventListener('pause', this.videoListeners)
    }
  },
  methods: {
    formatTime,
    segmentBeatDuration,
    applyDraft() {
      this.saved = this.onPreview(this.draft)
    },
    onKeydown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        this.$emit('dialog-close')
      }
    },
    onBpmChange(index: number, e: Event) {
      this.segments[index].bpm = clamp(
        Number((e.target as HTMLInputElement).value) || DEFAULT_SEGMENT.bpm,
        BPM_MIN,
        BPM_MAX,
      )
    },
    onNumeratorChange(index: number, e: Event) {
      this.segments[index].numerator = clamp(
        Math.round(Number((e.target as HTMLInputElement).value) || DEFAULT_SEGMENT.numerator),
        NUMERATOR_MIN,
        NUMERATOR_MAX,
      )
    },
    onDenominatorChange(index: number, e: Event) {
      const input = e.target as HTMLInputElement
      const value = Number(input.value)
      this.segments[index].denominator = (DENOMINATORS as readonly number[]).includes(value)
        ? value
        : DEFAULT_SEGMENT.denominator
      input.value = String(this.segments[index].denominator)
    },
    onFirstBeatChange(e: Event) {
      const input = e.target as HTMLInputElement
      const parsed = parseTime(input.value)
      if (Number.isFinite(parsed)) {
        this.segments[0].firstBeatTime = Math.max(0, parsed)
      }
      // 失焦后统一还原为规范格式，输入过程中不打断。
      input.value = formatTime(this.segments[0].firstBeatTime ?? 0)
    },
    nudgeFirstBeat(seconds: number) {
      const first = this.segments[0]
      first.firstBeatTime = Math.max(0, (first.firstBeatTime ?? 0) + seconds)
    },
    onStartBarChange(index: number, e: Event) {
      const input = e.target as HTMLInputElement
      const min = (this.segments[index - 1].startBar ?? 1) + 1
      const max = (this.segments[index + 1]?.startBar ?? Number.MAX_SAFE_INTEGER) - 1
      const value = Math.round(Number(input.value))
      if (Number.isSafeInteger(value) && value >= min && value <= max) {
        this.segments[index].startBar = value
      }
      input.value = String(this.segments[index].startBar)
    },
    batchEdit(mode: 'bpm' | 'numerator' | 'denominator') {
      const maps = { bpm: 'BPM', numerator: '分子', denominator: '分母' } as const
      const label = maps[mode]
      const value = window.prompt(`输入新的${label}，将应用到所有段落：`)
      if (value === null) {
        return
      }
      const num = Number(value)
      if (!Number.isFinite(num)) {
        return
      }
      if (mode === 'bpm') {
        const v = clamp(num, BPM_MIN, BPM_MAX)
        this.segments.forEach(s => {
          s.bpm = v
        })
      } else if (mode === 'numerator') {
        const v = clamp(Math.round(num), NUMERATOR_MIN, NUMERATOR_MAX)
        this.segments.forEach(s => {
          s.numerator = v
        })
      } else {
        const v = (DENOMINATORS as readonly number[]).includes(num)
          ? num
          : DEFAULT_SEGMENT.denominator
        this.segments.forEach(s => {
          s.denominator = v
        })
      }
    },
    addSegment() {
      const video = this.video as HTMLVideoElement
      const loc = locateBar(this.draft, video.currentTime)
      const curBar = loc ? Math.max(2, loc.bar) : 2
      const last = this.segments[this.segments.length - 1] ?? DEFAULT_SEGMENT
      const startBar = Math.max(curBar, (last?.startBar ?? 1) + 1)
      this.segments.push({
        bpm: last?.bpm ?? DEFAULT_SEGMENT.bpm,
        numerator: last?.numerator ?? DEFAULT_SEGMENT.numerator,
        denominator: last?.denominator ?? DEFAULT_SEGMENT.denominator,
        startBar,
      })
    },
    removeSegment(index: number) {
      this.segments.splice(index, 1)
    },
    tap() {
      const video = this.video as HTMLVideoElement
      if (video.paused) {
        return
      }
      const now = video.currentTime
      const gap = now - this.tapTimes[this.tapTimes.length - 1]
      if (gap <= 0 || gap > 4) {
        this.clearTap()
      }
      if (!this.tapTimes.length) {
        this.tapAnchor = this.segments[0].firstBeatTime ?? 0
      }
      this.tapTimes.push(now)
      if (this.tapTimes.length < 2) {
        return
      }
      const intervals: number[] = []
      for (let i = 1; i < this.tapTimes.length; i += 1) {
        intervals.push(this.tapTimes[i] - this.tapTimes[i - 1])
      }
      const sorted = [...intervals].sort((a, b) => a - b)
      const median = sorted[Math.floor(sorted.length / 2)]
      const valid = intervals.filter(d => d > median * 0.5 && d < median * 1.5)
      if (valid.length === 0) {
        this.tapTimes.length = 0
        return
      }
      const avg = valid.reduce((sum, d) => sum + d, 0) / valid.length
      const first = this.segments[0]
      this.tapValue = clamp(Math.round((60 / avg) * (4 / first.denominator)), BPM_MIN, BPM_MAX)
      if (this.snapFirstBeat) {
        // 只调整相位，保留首拍之前的完整前奏。
        const beat = segmentBeatDuration({ ...first, bpm: this.tapValue })
        const anchor = this.tapAnchor
        const tapped = this.tapTimes[0]
        const nearest = tapped + Math.round((anchor - tapped) / beat) * beat
        first.firstBeatTime = Math.round((nearest < 0 ? nearest + beat : nearest) * 1000) / 1000
      }
    },
    copyTapBpm() {
      if (!this.tapValue) {
        return
      }
      navigator.clipboard?.writeText(String(this.tapValue)).catch(none)
      this.copied = true
      window.setTimeout(() => {
        this.copied = false
      }, 1200)
    },
    clearTap() {
      this.tapTimes.length = 0
      this.tapValue = 0
    },
    cancel() {
      this.$emit('dialog-close')
    },
    deleteAll() {
      if (this.onDelete()) {
        this.$emit('dialog-close')
      }
    },
  },
})
</script>
