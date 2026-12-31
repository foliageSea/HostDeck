<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Copy, Download, Pause, Play, RefreshCw, Search } from '@lucide/vue'
import { systemdApi, type SystemdScope } from '@/api/systemd'
import { getUiApi } from '@/lib/ui'
import { useSettingsStore } from '@/stores/settings'
import { classifyJournalLine } from '../helpers'

const props = defineProps<{
  connectionId: string | null
  unit: string
  scope: SystemdScope
  initialPriority?: string
}>()

const settingsStore = useSettingsStore()

const linesLimit = ref(200)
const priority = ref(props.initialPriority ?? '')
const keyword = ref('')
const liveMode = ref(false)
const loading = ref(false)
const streamStatus = ref<'idle' | 'connecting' | 'live' | 'error'>('idle')
const errorText = ref('')
const content = ref('')
const logContainerRef = ref<HTMLElement | null>(null)

let abortController: AbortController | null = null
let generation = 0

const linesOptions = [
  { label: '100 行', value: 100 },
  { label: '200 行', value: 200 },
  { label: '500 行', value: 500 },
]

const priorityOptions = [
  { label: '全部级别', value: '' },
  { label: 'Error+', value: 'err' },
  { label: 'Warning+', value: 'warning' },
  { label: 'Info+', value: 'info' },
]

const renderedLines = computed(() => {
  const raw = content.value
  if (!raw) return []
  const query = keyword.value.trim().toLowerCase()
  return raw
    .split(/\r?\n/)
    .filter((line) => (query ? line.toLowerCase().includes(query) : true))
    .map((text, index) => ({
      index,
      text,
      level: classifyJournalLine(text),
    }))
})

function stopStream() {
  generation += 1
  abortController?.abort()
  abortController = null
  if (streamStatus.value === 'live' || streamStatus.value === 'connecting') {
    streamStatus.value = 'idle'
  }
}

async function scrollToBottom() {
  await nextTick()
  const el = logContainerRef.value
  if (el) {
    el.scrollTop = el.scrollHeight
  }
}

async function loadSnapshot() {
  stopStream()
  if (!props.connectionId || !props.unit) return
  const currentGen = generation
  loading.value = true
  errorText.value = ''
  try {
    const result = await systemdApi.getLogs(props.connectionId, props.unit, {
      scope: props.scope,
      lines: linesLimit.value,
      priority: priority.value || undefined,
    })
    if (currentGen !== generation) return
    content.value = result.content.trimEnd()
    await scrollToBottom()
  } catch (error) {
    if (currentGen !== generation) return
    errorText.value = error instanceof Error ? error.message : '加载服务日志失败。'
  } finally {
    if (currentGen === generation) {
      loading.value = false
    }
  }
}

async function startLiveStream() {
  stopStream()
  if (!props.connectionId || !props.unit) return
  const currentGen = generation
  const controller = new AbortController()
  abortController = controller
  content.value = ''
  errorText.value = ''
  loading.value = true
  streamStatus.value = 'connecting'

  try {
    await systemdApi.streamLogs(
      props.connectionId,
      props.unit,
      {
        scope: props.scope,
        lines: Math.min(linesLimit.value, 200),
        priority: priority.value || undefined,
      },
      (event) => {
        if (currentGen !== generation) return
        if (event.event === 'connected') {
          streamStatus.value = 'live'
          loading.value = false
        } else if (event.event === 'log') {
          streamStatus.value = 'live'
          loading.value = false
          const next = `${content.value}${event.data.text}`
          content.value = next.length > 1024 * 1024 ? next.slice(-1024 * 1024) : next
          void scrollToBottom()
        } else if (event.event === 'done') {
          streamStatus.value = 'idle'
          liveMode.value = false
        } else if (event.event === 'error') {
          streamStatus.value = 'error'
          errorText.value = event.data.message
          liveMode.value = false
        }
      },
      controller.signal,
    )
  } catch (error) {
    if (!controller.signal.aborted && currentGen === generation) {
      streamStatus.value = 'error'
      errorText.value = error instanceof Error ? error.message : '实时日志流断开。'
      liveMode.value = false
    }
  } finally {
    if (currentGen === generation) {
      loading.value = false
    }
  }
}

function toggleLiveMode() {
  liveMode.value = !liveMode.value
  if (liveMode.value) {
    void startLiveStream()
  } else {
    stopStream()
  }
}

function refresh() {
  if (liveMode.value) {
    void startLiveStream()
  } else {
    void loadSnapshot()
  }
}

async function copyLogs() {
  const text = renderedLines.value.map((line) => line.text).join('\n')
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    getUiApi().message.success('日志已复制')
  } catch {
    getUiApi().message.error('复制日志失败')
  }
}

function downloadLogs() {
  const text = renderedLines.value.map((line) => line.text).join('\n')
  if (!text) return
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${props.unit}-${Date.now()}.log`
  link.click()
  URL.revokeObjectURL(url)
}

watch(
  () => props.initialPriority,
  (nextPriority) => {
    if (nextPriority !== undefined && nextPriority !== priority.value) {
      priority.value = nextPriority
    }
  },
)

watch(
  () => [props.connectionId, props.unit, props.scope, linesLimit.value, priority.value] as const,
  () => {
    if (liveMode.value) {
      void startLiveStream()
    } else {
      void loadSnapshot()
    }
  },
  { immediate: true },
)

onBeforeUnmount(stopStream)
</script>

<template>
  <div class="logs-tab flex h-full min-h-0 flex-col" :class="{ 'is-dark': settingsStore.isDark }">
    <div class="logs-toolbar">
      <div class="flex flex-wrap items-center gap-[6px]">
        <NSelect
          v-model:value="linesLimit"
          size="tiny"
          class="w-[98px]"
          :options="linesOptions"
        />
        <NSelect
          v-model:value="priority"
          size="tiny"
          class="w-[116px]"
          :options="priorityOptions"
        />
        <NButton
          size="tiny"
          :type="liveMode ? 'success' : 'default'"
          secondary
          @click="toggleLiveMode"
        >
          <template #icon>
            <Pause v-if="liveMode" :size="12" />
            <Play v-else :size="12" />
          </template>
          {{ liveMode ? '实时跟踪中' : '实时跟踪' }}
        </NButton>
      </div>

      <div class="flex items-center gap-[6px]">
        <NInput
          v-model:value="keyword"
          size="tiny"
          :clearable="Boolean(keyword)"
          class="w-[160px]"
          placeholder="过滤日志"
        >
          <template #prefix><Search :size="12" class="opacity-55" /></template>
        </NInput>
        <NTooltip>
          <template #trigger>
            <NButton size="tiny" quaternary circle aria-label="刷新日志" :loading="loading" @click="refresh">
              <template #icon><RefreshCw :size="13" /></template>
            </NButton>
          </template>
          刷新日志
        </NTooltip>
        <NTooltip>
          <template #trigger>
            <NButton size="tiny" quaternary circle aria-label="复制日志" :disabled="!renderedLines.length" @click="copyLogs">
              <template #icon><Copy :size="13" /></template>
            </NButton>
          </template>
          复制日志
        </NTooltip>
        <NTooltip>
          <template #trigger>
            <NButton size="tiny" quaternary circle aria-label="下载日志" :disabled="!renderedLines.length" @click="downloadLogs">
              <template #icon><Download :size="13" /></template>
            </NButton>
          </template>
          下载日志
        </NTooltip>
      </div>
    </div>

    <div v-if="errorText" class="logs-error">
      {{ errorText }}
    </div>

    <NSpin :show="loading" class="min-h-0 flex-1" content-class="h-full">
      <div
        ref="logContainerRef"
        class="logs-viewport app-scrollbar h-full overflow-auto"
      >
        <template v-if="renderedLines.length">
          <div
            v-for="line in renderedLines"
            :key="line.index"
            class="log-line"
            :class="`level-${line.level}`"
          >
            {{ line.text }}
          </div>
        </template>
        <div v-else-if="!loading" class="flex h-full items-center justify-center text-[12px] opacity-55">
          {{ keyword.trim() ? '没有匹配的日志行' : '暂无 journalctl 日志记录' }}
        </div>
      </div>
    </NSpin>
  </div>
</template>

<style scoped>
.logs-toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.logs-error {
  flex: 0 0 auto;
  padding: 8px 14px;
  font-size: 12px;
  color: #dc2626;
  background: rgba(239, 68, 68, 0.1);
}

.is-dark .logs-error {
  color: #fca5a5;
}

.logs-viewport {
  padding: 10px 12px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.55;
  background: rgba(15, 23, 42, 0.04);
  user-select: text;
}

.is-dark .logs-viewport {
  background: rgba(2, 6, 23, 0.62);
}

.log-line {
  padding: 1px 4px;
  border-radius: 3px;
  white-space: pre-wrap;
  word-break: break-all;
}

.log-line.level-error {
  color: #dc2626;
  background: rgba(239, 68, 68, 0.08);
}

.is-dark .log-line.level-error {
  color: #f87171;
  background: rgba(239, 68, 68, 0.14);
}

.log-line.level-warning {
  color: #b45309;
  background: rgba(245, 158, 11, 0.08);
}

.is-dark .log-line.level-warning {
  color: #fbbf24;
  background: rgba(245, 158, 11, 0.12);
}
</style>
