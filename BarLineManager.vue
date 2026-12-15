<template>
  <div class="barline-editor">
    <div class="blm-toolbar">
      <input type="text" placeholder="搜索标题..." :value="query" @input="onQueryInput($event)" />
      <span class="blm-select">
        <button type="button" class="danger" :disabled="!selected.length" @click="removeSelected">
          删除所选 ({{ selected.length }})
        </button>
        <button type="button" @click="toggleAll">
          {{ allSelected ? '取消全选' : '选择全部' }}
        </button>
      </span>
      <span class="blm-io">
        <button type="button" @click="doExport">导出全部</button>
        <button type="button" @click="triggerImport">导入全部</button>
      </span>
      <span class="blm-sort">
        排序：
        <button
          type="button"
          :class="{ active: sortKey === 'openedAt' }"
          @click="setSort('openedAt')"
        >
          最后打开
        </button>
        <button
          type="button"
          :class="{ active: sortKey === 'createdAt' }"
          @click="setSort('createdAt')"
        >
          创建时间
        </button>
        <button type="button" @click="toggleOrder">{{ sortAsc ? '↑' : '↓' }}</button>
      </span>
    </div>
    <div class="blm-hint">显示 {{ displayCards.length }} / {{ cards.length }} 个视频</div>
    <div class="blm-grid">
      <div
        v-for="(card, index) in displayCards"
        :key="card.key"
        class="blm-card"
        :class="{ selected: selectedSet.has(card.key) }"
      >
        <a
          class="blm-card-inner"
          :href="cardHref(card)"
          :target="cardHref(card) ? '_blank' : undefined"
          rel="noopener"
        >
          <span class="blm-cover-wrap">
            <img
              v-if="card.cover"
              class="blm-cover"
              :src="card.cover"
              alt=""
              loading="lazy"
              referrerpolicy="no-referrer"
              @error="onCoverError(card)"
            />
            <div v-else class="blm-cover blm-cover-empty"></div>
            <span
              class="blm-check"
              :class="{ checked: selectedSet.has(card.key) }"
              @click.prevent.stop="toggleOne(card.key)"
            >
              {{ selectedSet.has(card.key) ? '✓' : '' }}
            </span>
          </span>
          <div class="blm-title">{{ card.title || `#${index + 1} (${card.key})` }}</div>
        </a>
      </div>
      <div v-if="!displayCards.length" class="blm-grid-empty">
        {{ cards.length ? '无匹配视频' : '暂无小节线配置' }}
      </div>
    </div>
    <div class="barline-actions">
      <button type="button" @click="cancel">关闭</button>
    </div>
  </div>
</template>

<script lang="ts">
import { Toast } from '@/core/toast'
import {
  BarConfig,
  deleteConfigs,
  importAllConfigs,
  loadAllConfigs,
  setVideoMeta,
  validateImport,
} from './config'
import { fetchVideoMeta } from './video-fetch'

/** 把 ISO 导出时间格式化为「xxxx年xx月xx日00:00:00」。 */
const formatExportTime = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) {
    return iso
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}年${pad(d.getMonth() + 1)}月${pad(d.getDate())}日${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

interface Card {
  key: string
  title: string
  cover: string
  bvid: string
  aid: string
  page?: number
  createdAt: number
  openedAt: number
}

export default Vue.extend({
  name: 'BarLineManager',
  props: { onConfigsChanged: { type: Function, required: true } },
  data() {
    return {
      cards: [] as Card[],
      loadVersion: 0,
      query: '',
      selected: [] as string[],
      sortKey: 'openedAt' as 'createdAt' | 'openedAt',
      sortAsc: false,
    }
  },
  computed: {
    displayCards(): Card[] {
      const q = this.query.trim().toLowerCase()
      let list = this.cards
      if (q) {
        list = list.filter(c => c.title.toLowerCase().includes(q))
      }
      const key = this.sortKey
      const asc = this.sortAsc
      return [...list].sort((a, b) => {
        const ap = key === 'createdAt' ? a.createdAt : a.openedAt
        const bp = key === 'createdAt' ? b.createdAt : b.openedAt
        return asc ? ap - bp : bp - ap
      })
    },
    selectedSet(): Set<string> {
      return new Set(this.selected)
    },
    allSelected(): boolean {
      return (
        this.displayCards.length > 0 && this.displayCards.every(c => this.selectedSet.has(c.key))
      )
    },
  },
  mounted() {
    this.loadCards()
    // 切回本标签页时自动刷新（面板打开期间其它标签页的改动）。
    document.addEventListener('visibilitychange', this.onVisibilityChange)
  },
  beforeDestroy() {
    this.loadVersion++
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
  },
  methods: {
    onVisibilityChange() {
      if (document.visibilityState === 'visible') {
        this.loadCards()
      }
    },
    onQueryInput(e: Event) {
      this.query = (e.target as HTMLInputElement).value
      this.selected = []
    },
    setSort(key: 'createdAt' | 'openedAt') {
      if (this.sortKey === key) {
        this.sortAsc = !this.sortAsc
      } else {
        this.sortKey = key
        this.sortAsc = false
      }
    },
    toggleOrder() {
      this.sortAsc = !this.sortAsc
    },
    toggleOne(key: string) {
      if (this.selected.includes(key)) {
        this.selected = this.selected.filter(k => k !== key)
      } else {
        this.selected.push(key)
      }
    },
    toggleAll() {
      if (this.allSelected) {
        this.selected = []
      } else {
        this.selected = this.displayCards.map(c => c.key)
      }
    },
    removeSelected() {
      const keys = this.displayCards.filter(c => this.selectedSet.has(c.key)).map(c => c.key)
      if (!keys.length) {
        return
      }
      if (!window.confirm(`确定删除选中的 ${keys.length} 个视频的小节线配置吗？`)) {
        return
      }
      try {
        deleteConfigs(keys)
      } catch {
        Toast.error('删除失败，原配置仍保留', '音乐小节线', 4000)
        return
      }
      this.onConfigsChanged(keys)
      this.selected = []
      this.loadCards()
    },
    cardHref(card: Card): string | undefined {
      const id = card.bvid || (card.aid && `av${card.aid}`)
      if (!id) {
        return undefined
      }
      return `https://www.bilibili.com/video/${id}${card.page ? `?p=${card.page}` : ''}`
    },
    onCoverError(card: Card) {
      card.cover = ''
      this.cards = [...this.cards]
    },
    readConfigs() {
      try {
        return loadAllConfigs()
      } catch {
        Toast.error('无法读取配置，已停止操作', '音乐小节线', 4000)
        return null
      }
    },
    async loadCards() {
      const version = ++this.loadVersion
      const all = this.readConfigs()
      if (!all) {
        return
      }
      const keys = Object.keys(all)
      this.cards = keys
        .map(key => {
          const cfg = all[key]
          return {
            key,
            title: cfg.videoTitle ?? '',
            cover: cfg.videoCover ?? '',
            bvid: cfg.bvid ?? '',
            page: cfg.page,
            aid: cfg.aid === key ? '' : cfg.aid ?? '',
            createdAt: cfg.createdAt ?? 0,
            openedAt: cfg.openedAt ?? 0,
          }
        })
        .sort((a, b) => b.openedAt - a.openedAt)
      // 清理已不存在的选中项
      const keySet = new Set(keys)
      this.selected = this.selected.filter(k => keySet.has(k))
      // 逐个补全，避免大量并发请求触发 API 限流。
      for (const key of keys) {
        if (version !== this.loadVersion) {
          return
        }
        await this.fetchMeta(key, all[key], version)
      }
    },
    async fetchMeta(key: string, cfg: BarConfig, version: number) {
      if (cfg.videoTitle && cfg.videoCover && cfg.bvid) {
        return
      }
      try {
        const meta = await fetchVideoMeta(key, cfg.aid === key ? undefined : cfg.aid, cfg.bvid)
        if (meta && version === this.loadVersion) {
          setVideoMeta(key, meta)
          const card = this.cards.find(c => c.key === key)
          if (card) {
            if (meta.page) {
              card.page = meta.page
            }
            if (meta.videoTitle) {
              card.title = meta.videoTitle
            }
            if (meta.videoCover) {
              card.cover = meta.videoCover
            }
            if (meta.bvid) {
              card.bvid = meta.bvid
            }
            if (meta.aid) {
              card.aid = meta.aid
            }
            this.cards = [...this.cards]
          }
        }
      } catch {
        // 忽略拉取失败
      }
    },
    doExport() {
      const data = this.readConfigs()
      if (!data) {
        return
      }
      const exportedData = { ...data, exportedAt: new Date().toISOString() }
      const blob = new Blob([JSON.stringify(exportedData, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const d = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
        d.getHours(),
      )}${pad(d.getMinutes())}${pad(d.getSeconds())}`
      a.download = `barline-${stamp}.json`
      a.click()
      URL.revokeObjectURL(url)
    },
    triggerImport() {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'application/json, .json'
      input.addEventListener('change', () => {
        const file = input.files?.[0]
        input.value = ''
        if (!file) {
          return
        }
        file
          .text()
          .then(text => {
            let data: Record<string, unknown>
            try {
              data = JSON.parse(text)
            } catch {
              const t = Toast.info('导入失败：文件不是有效 JSON', '导入全部小节线')
              window.setTimeout(() => t.dismiss?.(), 2000)
              return
            }
            if (!data || typeof data !== 'object' || Array.isArray(data)) {
              const t = Toast.info('导入失败：内容无效', '导入全部小节线')
              window.setTimeout(() => t.dismiss?.(), 2000)
              return
            }
            const meta = data.exportedAt
            const configs: Record<string, unknown> = { ...data }
            if (meta !== undefined) {
              delete configs.exportedAt
            }
            if (typeof meta !== 'string' || !Number.isFinite(Date.parse(meta))) {
              const t = Toast.info('导入失败：缺少导出时间', '导入全部小节线')
              window.setTimeout(() => t.dismiss?.(), 2500)
              return
            }
            const existing = this.readConfigs()
            if (!existing) {
              return
            }
            try {
              validateImport(configs)
            } catch {
              Toast.error('备份为空或包含无效的小节配置，已保留原数据', '导入失败', 4000)
              return
            }
            const currentCount = Object.keys(existing).length
            const importCount = Object.keys(configs).length
            const when = formatExportTime(meta)
            if (
              !window.confirm(
                `即将导入来自${when}的${importCount}项配置，完全覆盖当前的${currentCount}项配置`,
              )
            ) {
              return
            }
            try {
              importAllConfigs(configs)
            } catch {
              Toast.error('无法保存导入的配置', '导入失败', 4000)
              return
            }
            this.onConfigsChanged()
            Toast.info(`导入完成，共 ${importCount} 项`, '导入全部小节线', 2500)
            this.loadCards()
          })
          .catch(() => Toast.error('读取备份文件失败', '导入失败', 4000))
      })
      document.body.appendChild(input)
      input.click()
      input.remove()
    },
    cancel() {
      this.$emit('dialog-close')
    },
  },
})
</script>
