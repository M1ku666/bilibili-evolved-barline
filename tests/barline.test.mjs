import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CONFIG,
  DEFAULT_SEGMENT,
  barStartTime,
  beatNumberAt,
  locateBar,
  nextBeatAt,
  loadAllConfigs,
  saveConfig,
  importAllConfigs,
  normalizeConfig,
} from '../config.ts'

test('bar starts round-trip, including both sides of each boundary', () => {
  for (const [bpm, firstBeatTime] of [
    [120, 0],
    [120, 0.1],
    [90, 0.1],
    [130, 0],
  ]) {
    const cfg = { segments: [{ ...DEFAULT_SEGMENT, bpm, firstBeatTime }] }
    for (let n = 1; n <= 200; n++) {
      const t = barStartTime(cfg, n)
      assert.equal(locateBar(cfg, t)?.bar, n)
      assert.equal(beatNumberAt(cfg, t), 1)
      assert.equal(locateBar(cfg, t - 0.001)?.bar ?? 0, n - 1)
      assert.equal(locateBar(cfg, t + 0.001)?.bar, n)
      assert.ok(nextBeatAt(cfg, t).time > t)
    }
  }
})

test('a tempo change has one downbeat and no ambiguous start bar', () => {
  const change = { startBar: 3, bpm: 90, numerator: 3, denominator: 4 }
  const cfg = normalizeConfig({ segments: [DEFAULT_SEGMENT, change, change] })
  assert.equal(barStartTime(cfg, 3), 4)
  assert.equal(barStartTime(cfg, 4), 6)
  assert.equal(locateBar(cfg, 4).bar, 3)
  assert.equal(beatNumberAt(cfg, 4), 1)
  assert.deepEqual(nextBeatAt(cfg, 3.99), { time: 4, isBar: true })
})

test('manual start time is preserved across a tempo and time signature change', () => {
  const cfg = normalizeConfig({
    segments: [
      { ...DEFAULT_SEGMENT, firstBeatTime: 8.75 },
      { startBar: 3, bpm: 90, numerator: 6, denominator: 8 },
    ],
  })
  assert.equal(barStartTime(cfg, 4), 14.75)
  assert.equal(cfg.segments[0].firstBeatTime, 8.75)
})

test('invalid imports and unreadable storage never replace saved scores', () => {
  const state = {
    components: { barline: { options: { configs: JSON.stringify({ 321: DEFAULT_CONFIG }) } } },
  }
  globalThis.unsafeWindow = {
    bilibiliEvolved: {
      monkeyApis: {
        GM_getValue: (key, fallback) => structuredClone(state[key] ?? fallback),
        GM_setValue: (key, value) => {
          state[key] = value
        },
      },
    },
  }
  saveConfig('123', DEFAULT_CONFIG)
  state.components = {}
  const saved = loadAllConfigs()
  assert.deepEqual(saved['321'], DEFAULT_CONFIG)
  assert.equal(saved['123'].segments[0].bpm, 120)
  for (const bad of [
    {},
    { 123: {} },
    { 123: { segments: [null] } },
    { 123: { segments: [DEFAULT_SEGMENT, { ...DEFAULT_SEGMENT, startBar: 1 }] } },
  ]) {
    assert.throws(() => importAllConfigs(bad))
    assert.deepEqual(loadAllConfigs(), saved)
  }
  importAllConfigs(saved)
  assert.deepEqual(loadAllConfigs(), saved)
  const gm = unsafeWindow.bilibiliEvolved.monkeyApis
  gm.GM_setValue = () => {
    throw Error('quota')
  }
  assert.throws(() => saveConfig('234', DEFAULT_CONFIG))
  state['barline.configs'] = '{'
  let wrote = false
  gm.GM_setValue = () => {
    wrote = true
  }
  assert.throws(() => saveConfig('345', DEFAULT_CONFIG))
  assert.equal(wrote, false)
})
