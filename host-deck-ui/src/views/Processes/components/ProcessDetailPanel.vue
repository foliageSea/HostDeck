<script setup lang="ts">
import { computed } from 'vue'
import {
  Activity,
  Copy,
  Filter,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from '@lucide/vue'
import type { ProcessInfo } from '@/api/process'
import { getUiApi } from '@/lib/ui'
import { useSettingsStore } from '@/stores/settings'
import { extractProcessName, formatRssKb, processStateMeta } from '../helpers'

const props = defineProps<{
  process: ProcessInfo | null
  hasConnection: boolean
  killing: boolean
  closable?: boolean
}>()

const emit = defineEmits<{
  close: []
  kill: [process: ProcessInfo]
  filterByUser: [user: string]
}>()

const settingsStore = useSettingsStore()

const name = computed(() => (props.process ? extractProcessName(props.process.command) : ''))
const stateMeta = computed(() => (props.process ? processStateMeta(props.process.stat) : null))
const isInitProcess = computed(() => props.process?.pid === 1)

function loadTone(percent: number) {
  if (percent >= 50) return 'danger'
  if (percent >= 15) return 'warning'
  return 'normal'
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    getUiApi().message.success(`${label}已复制`)
  } catch {
    getUiApi().message.error(`复制${label}失败`)
  }
}
</script>

<template>
  <aside
    class="process-inspector flex h-full min-h-0 flex-col"
    :class="{ 'is-dark': settingsStore.isDark }"
    aria-label="进程详情"
  >
    <div
      v-if="!process"
      class="flex flex-1 flex-col items-center justify-center gap-[10px] p-[24px] text-center opacity-60"
    >
      <Activity :size="28" :stroke-width="1.5" />
      <span class="text-[13px]">选择左侧进程查看资源详情与操作</span>
    </div>

    <template v-else>
      <div class="inspector-hero">
        <div class="flex items-start justify-between gap-[8px]">
          <div class="min-w-0">
            <div class="inspector-name truncate" :title="name">{{ name }}</div>
            <div class="mt-[6px] flex flex-wrap items-center gap-[6px]">
              <button
                type="button"
                class="pid-pill"
                title="点击复制 PID"
                @click="copyText(String(process.pid), 'PID')"
              >
                <span>PID {{ process.pid }}</span>
                <Copy :size="11" />
              </button>
              <span v-if="stateMeta" class="state-badge" :class="`tone-${stateMeta.tone}`">
                <i class="state-dot" aria-hidden="true" />
                <span>{{ stateMeta.label }}</span>
              </span>
              <NTag v-if="isInitProcess" size="tiny" :bordered="false" type="warning">
                系统初始化进程
              </NTag>
            </div>
          </div>

          <button
            v-if="closable"
            type="button"
            class="icon-btn"
            aria-label="关闭详情面板"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </div>
      </div>

      <div class="inspector-body app-scrollbar">
        <div v-if="isInitProcess" class="critical-banner">
          <ShieldAlert :size="14" class="flex-none" />
          <span>PID 1 为系统核心初始化进程，禁止随意终止。</span>
        </div>

        <!-- Resource Usage Metrics -->
        <div class="metrics-grid">
          <div class="metric-tile">
            <div class="flex items-baseline justify-between">
              <span class="metric-label">CPU</span>
              <strong class="metric-val" :class="`tone-${loadTone(process.cpu)}`">
                {{ process.cpu.toFixed(1) }}%
              </strong>
            </div>
            <div class="meter-track">
              <div
                class="meter-fill"
                :class="`tone-${loadTone(process.cpu)}`"
                :style="{ width: `${Math.min(100, Math.max(0, process.cpu))}%` }"
              />
            </div>
          </div>

          <div class="metric-tile">
            <div class="flex items-baseline justify-between">
              <span class="metric-label">内存占比</span>
              <strong class="metric-val" :class="`tone-${loadTone(process.memory)}`">
                {{ process.memory.toFixed(1) }}%
              </strong>
            </div>
            <div class="meter-track">
              <div
                class="meter-fill"
                :class="`tone-${loadTone(process.memory)}`"
                :style="{ width: `${Math.min(100, Math.max(0, process.memory))}%` }"
              />
            </div>
          </div>

          <div class="metric-tile">
            <span class="metric-label">物理内存 (RSS)</span>
            <strong class="metric-val">{{ formatRssKb(process.rss) }}</strong>
          </div>

          <div class="metric-tile">
            <span class="metric-label">累计耗时</span>
            <strong class="metric-val">{{ process.time || '—' }}</strong>
          </div>
        </div>

        <!-- Metadata & Full Command -->
        <div class="detail-card">
          <dl class="detail-kv">
            <div>
              <dt>运行用户</dt>
              <dd>{{ process.user || '—' }}</dd>
            </div>
            <div>
              <dt>启动时间</dt>
              <dd class="font-mono">{{ process.start || '—' }}</dd>
            </div>
            <div class="col-span-2">
              <dt>进程状态 ({{ process.stat }})</dt>
              <dd>{{ stateMeta?.detail || process.stat }}</dd>
            </div>
          </dl>

          <div class="command-box mt-[12px]">
            <div class="mb-[4px] flex items-center justify-between gap-[6px]">
              <span class="flex items-center gap-[4px] text-[11px] opacity-65">
                <Terminal :size="12" />
                完整命令
              </span>
              <button
                type="button"
                class="icon-btn"
                aria-label="复制命令行"
                @click="copyText(process.command, '命令行')"
              >
                <Copy :size="12" />
              </button>
            </div>
            <code class="command-text">{{ process.command }}</code>
          </div>
        </div>

        <!-- Actions -->
        <div class="grid grid-cols-2 gap-[8px]">
          <NButton size="small" secondary @click="emit('filterByUser', process.user)">
            <template #icon><Filter :size="13" /></template>
            筛选同用户
          </NButton>
          <NButton
            size="small"
            secondary
            type="error"
            :disabled="!hasConnection || isInitProcess"
            :loading="killing"
            @click="emit('kill', process)"
          >
            <template #icon><Trash2 :size="13" /></template>
            结束进程
          </NButton>
        </div>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.process-inspector {
  border-left: 1px solid var(--app-border-subtle);
  background: rgba(248, 250, 252, 0.52);
}

.process-inspector.is-dark {
  background: rgba(15, 23, 42, 0.42);
}

.inspector-hero {
  flex: 0 0 auto;
  padding: 15px 16px 14px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.inspector-name {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.pid-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: rgba(148, 163, 184, 0.16);
  color: var(--app-text-primary);
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.pid-pill:hover {
  background: rgba(148, 163, 184, 0.25);
}

.state-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.state-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.state-badge.tone-success {
  background: rgba(34, 197, 94, 0.14);
  color: #15803d;
}
.is-dark .state-badge.tone-success {
  color: #4ade80;
}
.state-badge.tone-success .state-dot {
  background: #22c55e;
}

.state-badge.tone-warning {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}
.is-dark .state-badge.tone-warning {
  color: #fbbf24;
}
.state-badge.tone-warning .state-dot {
  background: #f59e0b;
}

.state-badge.tone-error {
  background: rgba(239, 68, 68, 0.14);
  color: #b91c1c;
}
.is-dark .state-badge.tone-error {
  color: #f87171;
}
.state-badge.tone-error .state-dot {
  background: #ef4444;
}

.state-badge.tone-neutral {
  background: rgba(148, 163, 184, 0.16);
  color: var(--app-text-secondary);
}
.state-badge.tone-neutral .state-dot {
  background: #94a3b8;
}

.inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.critical-banner {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 12px;
  background: rgba(245, 158, 11, 0.12);
  color: #b45309;
}

.is-dark .critical-banner {
  color: #fbbf24;
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metric-tile {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--app-border-subtle);
  background: var(--app-surface-card);
}

.metric-label {
  font-size: 11px;
  color: var(--app-text-secondary);
}

.metric-val {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.metric-val.tone-warning {
  color: #d97706;
}
.is-dark .metric-val.tone-warning {
  color: #fbbf24;
}

.metric-val.tone-danger {
  color: #dc2626;
}
.is-dark .metric-val.tone-danger {
  color: #f87171;
}

.meter-track {
  height: 4px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  overflow: hidden;
}

.meter-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--app-primary-color);
  transition: width 0.2s ease;
}

.meter-fill.tone-warning {
  background: #f59e0b;
}

.meter-fill.tone-danger {
  background: #ef4444;
}

.detail-card {
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--app-border-subtle);
  background: var(--app-surface-card);
}

.detail-kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
  margin: 0;
}

.detail-kv dt {
  font-size: 11px;
  color: var(--app-text-secondary);
}

.detail-kv dd {
  margin: 2px 0 0;
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.command-box {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.05);
}

.is-dark .command-box {
  background: rgba(2, 6, 23, 0.55);
}

.command-text {
  display: block;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.55;
  word-break: break-all;
  user-select: text;
  max-height: 140px;
  overflow-y: auto;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--app-text-secondary);
  cursor: pointer;
}

.icon-btn:hover {
  background: rgba(148, 163, 184, 0.18);
  color: var(--app-text-primary);
}
</style>
