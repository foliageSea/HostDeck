<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  RefreshCw,
  Search,
  Timer,
  Trash2,
} from '@lucide/vue'
import { processApi, type ProcessInfo } from '@/api/process'
import { getUiApi } from '@/lib/ui'
import { useSettingsStore } from '@/stores/settings'
import { useSshStore } from '@/stores/ssh'
import ProcessDetailPanel from './components/ProcessDetailPanel.vue'
import {
  extractProcessName,
  filterProcesses,
  formatRssKb,
  isAbnormalProcess,
  isHighLoadProcess,
  processStateMeta,
  sortProcesses,
  type ProcessQuickFilter,
  type ProcessSortDirection,
  type ProcessSortKey,
} from './helpers'

const props = defineProps<{
  initialKeyword?: string
  focusToken?: number
}>()

const sshStore = useSshStore()
const settingsStore = useSettingsStore()

const rootRef = ref<HTMLElement | null>(null)
const { width: containerWidth } = useElementSize(rootRef)
const isWideLayout = computed(() => containerWidth.value === 0 || containerWidth.value >= 940)

const loading = ref(false)
const killingPid = ref<number | null>(null)
const keyword = ref(props.initialKeyword ?? '')
const quickFilter = ref<ProcessQuickFilter>('all')
const selectedUser = ref('')
const sortKey = ref<ProcessSortKey>('cpu')
const sortDirection = ref<ProcessSortDirection>('desc')
const autoRefreshSeconds = ref(0)

const processes = ref<ProcessInfo[]>([])
const refreshAt = ref<Date | null>(null)
const selectedPid = ref<number | null>(null)
const narrowInspectorOpen = ref(false)
const sessionConnectionIds = new Set<string>()
let autoRefreshTimer: number | null = null

const autoRefreshOptions = [
  { label: '手动刷新', value: 0 },
  { label: '每 3 秒', value: 3 },
  { label: '每 5 秒', value: 5 },
  { label: '每 10 秒', value: 10 },
]

const hasConnection = computed(() => Boolean(sshStore.connectionId && sshStore.isConnected))

const userOptions = computed(() => {
  const users = Array.from(new Set(processes.value.map((p) => p.user).filter(Boolean))).sort()
  return [
    { label: '全部用户', value: '' },
    ...users.map((user) => ({ label: user, value: user })),
  ]
})

const visibleProcesses = computed(() =>
  sortProcesses(
    filterProcesses(processes.value, {
      keyword: keyword.value,
      quick: quickFilter.value,
      user: selectedUser.value,
    }),
    sortKey.value,
    sortDirection.value,
  ),
)

const isFiltered = computed(
  () =>
    quickFilter.value !== 'all' ||
    selectedUser.value !== '' ||
    keyword.value.trim().length > 0,
)

const runningCount = computed(
  () => processes.value.filter((p) => p.stat.trim().charAt(0).toUpperCase() === 'R').length,
)
const highLoadCount = computed(
  () => processes.value.filter((p) => isHighLoadProcess(p)).length,
)
const abnormalCount = computed(
  () => processes.value.filter((p) => isAbnormalProcess(p)).length,
)
const totalCpu = computed(() =>
  processes.value.reduce((sum, item) => sum + (Number.isFinite(item.cpu) ? item.cpu : 0), 0),
)
const totalRssKb = computed(() =>
  processes.value.reduce((sum, item) => sum + (Number.isFinite(item.rss) ? item.rss : 0), 0),
)

const selectedProcess = computed(
  () => visibleProcesses.value.find((item) => item.pid === selectedPid.value) ?? null,
)

const showInspector = computed(
  () => isWideLayout.value || (narrowInspectorOpen.value && selectedProcess.value !== null),
)

watch(
  () => [props.initialKeyword, props.focusToken] as const,
  ([nextKeyword]) => {
    if (typeof nextKeyword === 'string' && nextKeyword.trim()) {
      keyword.value = nextKeyword.trim()
      quickFilter.value = 'all'
      selectedUser.value = ''
      const maybePid = Number(nextKeyword.trim())
      if (Number.isInteger(maybePid) && maybePid > 0) {
        selectedPid.value = maybePid
      }
    }
  },
)

watch(
  [visibleProcesses, isWideLayout],
  ([list, wide]) => {
    if (!list.length) {
      selectedPid.value = null
      narrowInspectorOpen.value = false
      return
    }
    if (selectedPid.value !== null && list.some((item) => item.pid === selectedPid.value)) {
      return
    }
    selectedPid.value = wide ? list[0]!.pid : null
  },
  { immediate: true },
)

function clearAutoRefresh() {
  if (autoRefreshTimer !== null) {
    window.clearInterval(autoRefreshTimer)
    autoRefreshTimer = null
  }
}

watch(autoRefreshSeconds, (seconds) => {
  clearAutoRefresh()
  if (seconds > 0) {
    autoRefreshTimer = window.setInterval(() => {
      if (hasConnection.value && !loading.value && document.visibilityState === 'visible') {
        void fetchProcesses({ silent: true })
      }
    }, seconds * 1000)
  }
})

function toggleSort(nextKey: ProcessSortKey) {
  if (sortKey.value === nextKey) {
    sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = nextKey
    sortDirection.value = nextKey === 'cpu' || nextKey === 'memory' || nextKey === 'rss' ? 'desc' : 'asc'
  }
}

function resetFilters() {
  quickFilter.value = 'all'
  selectedUser.value = ''
  keyword.value = ''
}

function selectProcess(item: ProcessInfo) {
  selectedPid.value = item.pid
  if (!isWideLayout.value) {
    narrowInspectorOpen.value = true
  }
}

function handleListKeydown(event: KeyboardEvent) {
  const list = visibleProcesses.value
  if (!list.length) return
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const currentIndex = list.findIndex((item) => item.pid === selectedPid.value)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const nextIndex =
    currentIndex === -1
      ? 0
      : Math.max(0, Math.min(list.length - 1, currentIndex + delta))
  selectedPid.value = list[nextIndex]!.pid
}

function cpuTone(cpu: number) {
  if (cpu >= 50) return 'danger'
  if (cpu >= 15) return 'warning'
  return 'normal'
}

function formatRefreshAt(value: Date | null) {
  if (!value) return '尚未刷新'
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
}

async function fetchProcesses(options: { silent?: boolean } = {}) {
  const connectionId = sshStore.connectionId
  if (!connectionId) {
    if (!options.silent) {
      getUiApi().message.warning('请先连接 SSH。')
    }
    return
  }

  if (!options.silent) {
    loading.value = true
  }
  sessionConnectionIds.add(connectionId)
  try {
    processes.value = await processApi.list(connectionId)
    refreshAt.value = new Date()
  } catch (error) {
    if (!options.silent) {
      getUiApi().message.error(error instanceof Error ? error.message : '加载进程列表失败。')
    }
  } finally {
    if (!options.silent) {
      loading.value = false
    }
  }
}

function confirmKill(process: ProcessInfo) {
  if (!sshStore.connectionId) {
    getUiApi().message.warning('请先连接 SSH。')
    return
  }
  if (process.pid === 1) {
    getUiApi().message.warning('PID 1 为系统核心进程，不允许终止。')
    return
  }

  getUiApi().dialog.warning({
    title: '结束进程',
    content: `确认结束 ${extractProcessName(process.command)} (PID ${process.pid})？\n${process.command}`,
    positiveText: 'Kill',
    negativeText: '取消',
    onPositiveClick: async () => {
      const connectionId = sshStore.connectionId
      if (!connectionId) return
      sessionConnectionIds.add(connectionId)
      killingPid.value = process.pid
      try {
        await processApi.kill(connectionId, process.pid)
        getUiApi().message.success(`已向 PID ${process.pid} 发送结束信号。`)
        await fetchProcesses()
      } catch (error) {
        getUiApi().message.error(error instanceof Error ? error.message : '结束进程失败。')
      } finally {
        killingPid.value = null
      }
    },
  })
}

function handleFilterByUser(user: string) {
  selectedUser.value = user
  narrowInspectorOpen.value = false
}

onMounted(() => {
  if (hasConnection.value) {
    void fetchProcesses()
  }
})

onBeforeUnmount(() => {
  clearAutoRefresh()
  for (const connectionId of sessionConnectionIds) {
    void processApi.closeSession(connectionId).catch(() => undefined)
  }
})
</script>

<template>
  <div
    ref="rootRef"
    class="process-view flex h-full min-h-0 flex-col overflow-hidden"
    :class="{ 'is-dark': settingsStore.isDark }"
  >
    <!-- Unified Header Bar -->
    <header class="proc-header">
      <div class="flex min-w-0 flex-wrap items-center gap-[12px]">
        <div class="flex items-center gap-[10px]">
          <div class="proc-title-icon">
            <Activity :size="18" />
          </div>
          <h1 class="m-0 text-[18px] font-700 leading-tight">进程管理</h1>
        </div>

        <nav class="scope-pills" aria-label="进程状态筛选">
          <button
            type="button"
            class="scope-pill"
            :class="{ active: quickFilter === 'all' }"
            :aria-pressed="quickFilter === 'all'"
            @click="quickFilter = 'all'"
          >
            <span>全部</span>
            <strong>{{ processes.length }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-success"
            :class="{ active: quickFilter === 'running' }"
            :aria-pressed="quickFilter === 'running'"
            @click="quickFilter = quickFilter === 'running' ? 'all' : 'running'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>运行中</span>
            <strong>{{ runningCount }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-warning"
            :class="{ active: quickFilter === 'highLoad' }"
            :aria-pressed="quickFilter === 'highLoad'"
            @click="quickFilter = quickFilter === 'highLoad' ? 'all' : 'highLoad'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>高负载</span>
            <strong>{{ highLoadCount }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-error"
            :class="{ active: quickFilter === 'abnormal' }"
            :aria-pressed="quickFilter === 'abnormal'"
            @click="quickFilter = quickFilter === 'abnormal' ? 'all' : 'abnormal'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>异常</span>
            <strong>{{ abnormalCount }}</strong>
          </button>
        </nav>
      </div>

      <div class="flex flex-wrap items-center justify-end gap-[8px]">
        <NSelect
          v-model:value="selectedUser"
          size="small"
          class="w-[132px]"
          :options="userOptions"
          filterable
        />

        <NInput
          v-model:value="keyword"
          :clearable="Boolean(keyword)"
          size="small"
          class="proc-search"
          placeholder="PID / 用户 / 命令"
        >
          <template #prefix>
            <Search :size="14" class="opacity-55" />
          </template>
        </NInput>

        <NSelect
          v-model:value="autoRefreshSeconds"
          size="small"
          class="w-[120px]"
          :options="autoRefreshOptions"
        />

        <NTooltip>
          <template #trigger>
            <NButton
              circle
              secondary
              size="small"
              :loading="loading"
              :disabled="!hasConnection"
              aria-label="刷新进程列表"
              @click="fetchProcesses()"
            >
              <template #icon><RefreshCw :size="15" /></template>
            </NButton>
          </template>
          立即刷新
        </NTooltip>
      </div>
    </header>

    <!-- Main Master-Detail Workspace -->
    <div class="relative flex min-h-0 flex-1 overflow-hidden">
      <section class="flex min-w-0 flex-1 flex-col overflow-hidden" aria-label="进程列表">
        <div class="proc-list-head" role="row">
          <button type="button" class="col-head col-name" @click="toggleSort('name')">
            <span>进程 / 命令</span>
            <ArrowUp v-if="sortKey === 'name' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'name' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-pid" @click="toggleSort('pid')">
            <span>PID / 用户</span>
            <ArrowUp v-if="sortKey === 'pid' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'pid' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-cpu justify-end" @click="toggleSort('cpu')">
            <span>CPU</span>
            <ArrowUp v-if="sortKey === 'cpu' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'cpu' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-mem justify-end" @click="toggleSort('rss')">
            <span>内存 / RSS</span>
            <ArrowUp v-if="sortKey === 'rss' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'rss' && sortDirection === 'desc'" :size="12" />
          </button>
          <div class="col-head col-action justify-end">
            <span>操作</span>
          </div>
        </div>

        <NSpin :show="loading" class="min-h-0 flex-1" content-class="h-full">
          <div
            v-if="visibleProcesses.length"
            class="proc-list-body app-scrollbar h-full overflow-y-auto"
            role="listbox"
            tabindex="0"
            @keydown="handleListKeydown"
          >
            <div
              v-for="item in visibleProcesses"
              :key="item.pid"
              class="proc-row"
              :class="{ selected: selectedPid === item.pid }"
              role="option"
              :aria-selected="selectedPid === item.pid"
              @click="selectProcess(item)"
            >
              <!-- Process Name & Command -->
              <div class="col-name min-w-0">
                <div class="flex items-center gap-[6px] min-w-0">
                  <i
                    class="state-dot-sm"
                    :class="`tone-${processStateMeta(item.stat).tone}`"
                    :title="processStateMeta(item.stat).detail"
                    aria-hidden="true"
                  />
                  <span class="proc-name truncate">{{ extractProcessName(item.command) }}</span>
                  <span class="stat-code">{{ item.stat }}</span>
                </div>
                <div class="proc-cmd truncate" :title="item.command">
                  {{ item.command }}
                </div>
              </div>

              <!-- PID & User -->
              <div class="col-pid min-w-0">
                <div class="proc-pid">{{ item.pid }}</div>
                <div class="proc-user truncate" :title="item.user">{{ item.user }}</div>
              </div>

              <!-- CPU -->
              <div class="col-cpu">
                <div class="metric-num" :class="`tone-${cpuTone(item.cpu)}`">
                  {{ item.cpu.toFixed(1) }}%
                </div>
                <div class="mini-bar">
                  <div
                    class="mini-bar-fill"
                    :class="`tone-${cpuTone(item.cpu)}`"
                    :style="{ width: `${Math.min(100, Math.max(0, item.cpu))}%` }"
                  />
                </div>
              </div>

              <!-- Memory / RSS -->
              <div class="col-mem">
                <div class="metric-num">{{ formatRssKb(item.rss) }}</div>
                <div class="metric-sub">{{ item.memory.toFixed(1) }}%</div>
              </div>

              <!-- Quick Kill -->
              <div class="col-action flex items-center justify-end" @click.stop>
                <NTooltip>
                  <template #trigger>
                    <NButton
                      class="row-kill-btn"
                      size="tiny"
                      quaternary
                      circle
                      type="error"
                      :disabled="!hasConnection || item.pid === 1"
                      :loading="killingPid === item.pid"
                      aria-label="结束进程"
                      @click="confirmKill(item)"
                    >
                      <template #icon><Trash2 :size="13" /></template>
                    </NButton>
                  </template>
                  {{ item.pid === 1 ? '核心进程不可终止' : '结束进程 (Kill)' }}
                </NTooltip>
              </div>
            </div>
          </div>

          <div
            v-else-if="!loading"
            class="flex h-full flex-col items-center justify-center gap-[10px] p-[24px] text-center"
          >
            <Activity :size="30" :stroke-width="1.5" class="opacity-35" />
            <div class="text-[13px] opacity-70">
              {{ isFiltered ? '没有匹配的进程' : '暂无进程数据' }}
            </div>
            <NButton v-if="isFiltered" size="small" secondary @click="resetFilters">
              重置筛选
            </NButton>
          </div>
        </NSpin>
      </section>

      <!-- Wide Layout Inspector -->
      <ProcessDetailPanel
        v-if="isWideLayout"
        class="w-[348px] flex-none"
        :process="selectedProcess"
        :has-connection="hasConnection"
        :killing="selectedProcess ? killingPid === selectedProcess.pid : false"
        @kill="confirmKill"
        @filter-by-user="handleFilterByUser"
      />

      <!-- Narrow Layout Overlay Inspector -->
      <Transition name="inspector-slide">
        <div
          v-if="!isWideLayout && showInspector"
          class="inspector-backdrop"
          @click="narrowInspectorOpen = false"
        >
          <ProcessDetailPanel
            class="inspector-drawer"
            closable
            :process="selectedProcess"
            :has-connection="hasConnection"
            :killing="selectedProcess ? killingPid === selectedProcess.pid : false"
            @click.stop
            @close="narrowInspectorOpen = false"
            @kill="confirmKill"
            @filter-by-user="handleFilterByUser"
          />
        </div>
      </Transition>
    </div>

    <!-- Compact Status Bar -->
    <footer class="proc-statusbar">
      <div class="flex min-w-0 items-center gap-[12px]">
        <span class="truncate">
          <template v-if="isFiltered">
            显示 {{ visibleProcesses.length }} / {{ processes.length }} 个进程
          </template>
          <template v-else>
            共 {{ processes.length }} 个进程
          </template>
        </span>
        <span class="font-mono opacity-85">CPU 合计 {{ totalCpu.toFixed(1) }}%</span>
        <span class="font-mono opacity-85">RSS 合计 {{ formatRssKb(totalRssKb) }}</span>
      </div>
      <div class="flex flex-none items-center gap-[10px]">
        <span v-if="autoRefreshSeconds > 0" class="inline-flex items-center gap-[4px] text-[#22c55e]">
          <Timer :size="11" />
          <span>{{ autoRefreshSeconds }}s 自动刷新</span>
        </span>
        <span>{{ formatRefreshAt(refreshAt) }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.process-view {
  color: var(--app-text-primary);
  background: transparent;
}

.proc-header {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  min-height: 60px;
  padding: 11px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.proc-title-icon {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 9px;
  color: #2563eb;
  background: rgba(37, 99, 235, 0.14);
}

.is-dark .proc-title-icon {
  color: #60a5fa;
  background: rgba(59, 130, 246, 0.2);
}

.scope-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.scope-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.12);
  color: var(--app-text-secondary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.scope-pill strong {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--app-text-primary);
}

.scope-pill:hover {
  background: rgba(148, 163, 184, 0.2);
}

.scope-pill.active {
  border-color: var(--app-primary-border);
  background: var(--app-primary-soft);
  color: var(--app-text-primary);
}

.scope-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.scope-pill.tone-success .scope-dot {
  background: #22c55e;
}
.scope-pill.tone-warning .scope-dot {
  background: #f59e0b;
}
.scope-pill.tone-error .scope-dot {
  background: #ef4444;
}

.proc-search {
  width: 236px;
}

.proc-list-head {
  display: grid;
  grid-template-columns: minmax(210px, 1fr) 108px 86px 96px 46px;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 18px;
  border-bottom: 1px solid var(--app-border-subtle);
  background: rgba(148, 163, 184, 0.05);
  font-size: 11px;
  font-weight: 600;
  color: var(--app-text-secondary);
}

.col-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.col-head.col-action {
  cursor: default;
}

.col-head:not(.col-action):hover {
  color: var(--app-text-primary);
}

.proc-list-body:focus {
  outline: none;
}

.proc-row {
  position: relative;
  display: grid;
  grid-template-columns: minmax(210px, 1fr) 108px 86px 96px 46px;
  align-items: center;
  gap: 10px;
  min-height: 54px;
  padding: 8px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.proc-row:hover {
  background: rgba(148, 163, 184, 0.08);
}

.proc-row.selected {
  background: var(--app-primary-soft);
}

.proc-row.selected::before {
  content: '';
  position: absolute;
  top: 6px;
  bottom: 6px;
  left: 4px;
  width: 3px;
  border-radius: 3px;
  background: var(--app-primary-color);
}

.state-dot-sm {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
}

.state-dot-sm.tone-success {
  background: #22c55e;
}
.state-dot-sm.tone-warning {
  background: #f59e0b;
}
.state-dot-sm.tone-error {
  background: #ef4444;
}
.state-dot-sm.tone-neutral {
  background: #94a3b8;
}

.proc-name {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 600;
}

.stat-code {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: 4px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  background: rgba(148, 163, 184, 0.15);
  color: var(--app-text-secondary);
}

.proc-cmd {
  margin-top: 2px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--app-text-secondary);
  opacity: 0.85;
}

.proc-pid {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.proc-user {
  margin-top: 2px;
  font-size: 11px;
  color: var(--app-text-secondary);
}

.col-cpu,
.col-mem {
  text-align: right;
}

.metric-num {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.metric-num.tone-warning {
  color: #d97706;
}
.is-dark .metric-num.tone-warning {
  color: #fbbf24;
}
.metric-num.tone-danger {
  color: #dc2626;
}
.is-dark .metric-num.tone-danger {
  color: #f87171;
}

.metric-sub {
  margin-top: 2px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--app-text-secondary);
}

.mini-bar {
  margin-top: 4px;
  height: 3px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  overflow: hidden;
}

.mini-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--app-primary-color);
}

.mini-bar-fill.tone-warning {
  background: #f59e0b;
}

.mini-bar-fill.tone-danger {
  background: #ef4444;
}

.row-kill-btn {
  opacity: 0.45;
  transition: opacity 0.14s ease;
}

.proc-row:hover .row-kill-btn,
.proc-row.selected .row-kill-btn {
  opacity: 1;
}

.inspector-backdrop {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  justify-content: flex-end;
  background: rgba(15, 23, 42, 0.28);
  backdrop-filter: blur(2px);
}

.inspector-drawer {
  width: min(360px, 90%);
  height: 100%;
  background: var(--app-surface-window);
  box-shadow: -8px 0 24px rgba(15, 23, 42, 0.18);
}

.inspector-slide-enter-active,
.inspector-slide-leave-active {
  transition: opacity 0.18s ease;
}

.inspector-slide-enter-from,
.inspector-slide-leave-to {
  opacity: 0;
}

.proc-statusbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 30px;
  padding: 0 18px;
  border-top: 1px solid var(--app-border-subtle);
  font-size: 11px;
  color: var(--app-text-secondary);
}
</style>
