<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowUpRight,
  Copy,
  FileCode2,
  Pencil,
  Play,
  RotateCw,
  Save,
  ScrollText,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  X,
} from '@lucide/vue'
import {
  systemdApi,
  type SystemdAction,
  type SystemdScope,
  type SystemdUnitDetail,
  type SystemdUnitFileContent,
  type SystemdUnitSummary,
} from '@/api/systemd'
import { buildSystemdDiagnosePrompt, openAiDiagnose } from '@/lib/ai-diagnose'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import SystemdLogsTab from './SystemdLogsTab.vue'
import {
  formatCpuDuration,
  formatMemoryBytes,
  serviceStatusMeta,
  splitServiceName,
  unitFileStateMeta,
} from '../helpers'

type InspectorTab = 'overview' | 'logs' | 'unit'

const props = defineProps<{
  connectionId: string | null
  scope: SystemdScope
  unit: SystemdUnitSummary | null
  detail: SystemdUnitDetail | null
  detailLoading: boolean
  canManage: boolean
  actionLoading: SystemdAction | null
  closable?: boolean
}>()

const emit = defineEmits<{
  close: []
  action: [action: SystemdAction]
  openProcess: [pid: number]
  unitSaved: []
}>()

const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()

const activeTab = ref<InspectorTab>('overview')
const logPriorityPreset = ref<string | undefined>(undefined)
const diagnosing = ref(false)

const unitFile = ref<SystemdUnitFileContent | null>(null)
const unitFileLoading = ref(false)
const unitFileError = ref('')
const editingUnitFile = ref(false)
const unitDraft = ref('')
const reloadAfterSave = ref(true)
const savingUnitFile = ref(false)

const unitParts = computed(() =>
  props.unit ? splitServiceName(props.unit.name) : { base: '', suffix: '' },
)

const effectiveActiveState = computed(
  () => props.detail?.activeState ?? props.unit?.activeState ?? 'inactive',
)
const effectiveSubState = computed(
  () => props.detail?.subState ?? props.unit?.subState ?? 'dead',
)
const effectiveUnitFileState = computed(
  () => props.detail?.unitFileState ?? props.unit?.unitFileState ?? 'unknown',
)
const statusMeta = computed(() =>
  serviceStatusMeta(effectiveActiveState.value, effectiveSubState.value),
)
const autoStartMeta = computed(() => unitFileStateMeta(effectiveUnitFileState.value))
const isRunning = computed(() => effectiveActiveState.value === 'active')
const isFailed = computed(() => effectiveActiveState.value === 'failed')

watch(
  () => [props.unit?.name, props.scope] as const,
  () => {
    unitFile.value = null
    unitFileError.value = ''
    editingUnitFile.value = false
    logPriorityPreset.value = undefined
    if (activeTab.value === 'unit') {
      void loadUnitFile()
    }
  },
)

watch(activeTab, (tab) => {
  if (tab === 'unit' && props.unit && !unitFile.value && !unitFileLoading.value) {
    void loadUnitFile()
  }
})

async function loadUnitFile() {
  if (!props.connectionId || !props.unit) return
  unitFileLoading.value = true
  unitFileError.value = ''
  try {
    const file = await systemdApi.readUnitFile(props.connectionId, props.unit.name, props.scope)
    unitFile.value = file
    unitDraft.value = file.content
  } catch (error) {
    unitFileError.value = error instanceof Error ? error.message : '读取 Unit 配置文件失败。'
  } finally {
    unitFileLoading.value = false
  }
}

function startEditUnitFile() {
  if (!unitFile.value) return
  unitDraft.value = unitFile.value.content
  editingUnitFile.value = true
}

function cancelEditUnitFile() {
  editingUnitFile.value = false
  unitDraft.value = unitFile.value?.content ?? ''
}

async function saveUnitFile() {
  if (!props.connectionId || !props.unit) return
  savingUnitFile.value = true
  try {
    const saved = await systemdApi.saveUnitFile(props.connectionId, props.unit.name, unitDraft.value, {
      scope: props.scope,
      daemonReload: reloadAfterSave.value,
    })
    unitFile.value = saved
    editingUnitFile.value = false
    getUiApi().message.success(
      reloadAfterSave.value ? 'Unit 配置已保存并执行 daemon-reload' : 'Unit 配置已保存',
    )
    emit('unitSaved')
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '保存 Unit 配置失败。')
  } finally {
    savingUnitFile.value = false
  }
}

function inspectErrorLogs() {
  logPriorityPreset.value = 'err'
  activeTab.value = 'logs'
}

async function diagnoseFailedService() {
  if (!props.unit) return
  diagnosing.value = true
  let recentErrorLogs = ''
  if (props.connectionId) {
    try {
      const logSnap = await systemdApi.getLogs(props.connectionId, props.unit.name, {
        scope: props.scope,
        lines: 60,
        priority: 'err',
      })
      recentErrorLogs = logSnap.content
    } catch {
      // Fall back to detail metadata if journalctl fails.
    }
  }
  diagnosing.value = false
  openAiDiagnose(desktopStore, {
    source: 'systemd',
    title: `服务 ${props.unit.name} 异常诊断`,
    prompt: buildSystemdDiagnosePrompt({
      unit: props.unit,
      detail: props.detail,
      scope: props.scope,
      recentErrorLogs,
    }),
  })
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
    class="systemd-inspector flex h-full min-h-0 flex-col"
    :class="{ 'is-dark': settingsStore.isDark }"
    aria-label="服务详情"
  >
    <div
      v-if="!unit"
      class="flex flex-1 flex-col items-center justify-center gap-[10px] p-[24px] text-center opacity-60"
    >
      <SlidersHorizontal :size="28" :stroke-width="1.5" />
      <span class="text-[13px]">选择左侧服务查看详情、日志与配置</span>
    </div>

    <template v-else>
      <!-- Hero & Lifecycle Controls -->
      <div class="inspector-hero">
        <div class="flex items-start justify-between gap-[8px]">
          <div class="min-w-0">
            <div class="flex flex-wrap items-baseline gap-[2px]">
              <span class="inspector-unit-base truncate">{{ unitParts.base }}</span>
              <span class="inspector-unit-suffix">{{ unitParts.suffix }}</span>
            </div>
            <div class="mt-[6px] flex flex-wrap items-center gap-[6px]">
              <span class="status-badge" :class="`tone-${statusMeta.tone}`">
                <i class="status-dot" aria-hidden="true" />
                <span>{{ statusMeta.label }}</span>
              </span>
              <NTag v-if="unit.isCritical" size="tiny" :bordered="false" type="warning">
                关键系统服务
              </NTag>
              <NTag v-if="detail?.isCustom" size="tiny" :bordered="false" type="info">
                自定义配置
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

        <!-- Primary Lifecycle Actions -->
        <div class="mt-[12px] flex flex-wrap items-center justify-between gap-[8px]">
          <div class="flex flex-wrap items-center gap-[6px]">
            <NButton
              v-if="!isRunning"
              size="small"
              type="primary"
              :disabled="!canManage"
              :loading="actionLoading === 'start'"
              @click="emit('action', 'start')"
            >
              <template #icon><Play :size="13" /></template>
              启动
            </NButton>
            <NButton
              v-else
              size="small"
              secondary
              type="error"
              :disabled="!canManage"
              :loading="actionLoading === 'stop'"
              @click="emit('action', 'stop')"
            >
              <template #icon><Square :size="12" /></template>
              停止
            </NButton>

            <NButton
              size="small"
              secondary
              :disabled="!canManage"
              :loading="actionLoading === 'restart'"
              @click="emit('action', 'restart')"
            >
              <template #icon><RotateCw :size="13" /></template>
              重启
            </NButton>

            <NButton
              v-if="detail?.canReload"
              size="small"
              secondary
              :disabled="!canManage || !isRunning"
              :loading="actionLoading === 'reload'"
              @click="emit('action', 'reload')"
            >
              重载
            </NButton>
          </div>

          <div v-if="autoStartMeta.canToggle" class="flex items-center gap-[6px]">
            <span class="text-[12px] opacity-75">开机自启</span>
            <NSwitch
              size="small"
              :value="autoStartMeta.enabled"
              :disabled="!canManage"
              :loading="actionLoading === 'enable' || actionLoading === 'disable'"
              @update:value="(val: boolean) => emit('action', val ? 'enable' : 'disable')"
            />
          </div>
          <span v-else class="text-[12px] opacity-65">自启：{{ autoStartMeta.label }}</span>
        </div>

        <!-- Inspector Sub-tabs -->
        <div class="inspector-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="inspector-tab"
            :class="{ active: activeTab === 'overview' }"
            :aria-selected="activeTab === 'overview'"
            @click="activeTab = 'overview'"
          >
            <SlidersHorizontal :size="13" />
            <span>概览</span>
          </button>
          <button
            type="button"
            role="tab"
            class="inspector-tab"
            :class="{ active: activeTab === 'logs' }"
            :aria-selected="activeTab === 'logs'"
            @click="activeTab = 'logs'"
          >
            <ScrollText :size="13" />
            <span>日志</span>
          </button>
          <button
            type="button"
            role="tab"
            class="inspector-tab"
            :class="{ active: activeTab === 'unit' }"
            :aria-selected="activeTab === 'unit'"
            @click="activeTab = 'unit'"
          >
            <FileCode2 :size="13" />
            <span>Unit 配置</span>
          </button>
        </div>
      </div>

      <!-- Tab 1: Overview -->
      <div v-if="activeTab === 'overview'" class="inspector-body app-scrollbar">
        <NSpin :show="detailLoading">
          <div class="flex flex-col gap-[12px]">
            <div v-if="isFailed" class="failed-banner">
              <AlertTriangle :size="15" class="flex-none" />
              <div class="min-w-0 flex-1">
                <div class="text-[12px] font-600">
                  服务处于失败状态{{ detail?.result ? `（${detail.result}）` : '' }}
                </div>
              </div>
              <div class="flex flex-none items-center gap-[6px]">
                <NButton size="tiny" type="error" secondary @click="inspectErrorLogs">
                  错误日志
                </NButton>
                <NButton
                  size="tiny"
                  type="primary"
                  secondary
                  :loading="diagnosing"
                  @click="diagnoseFailedService"
                >
                  <template #icon><Sparkles :size="12" /></template>
                  AI 诊断
                </NButton>
              </div>
            </div>

            <div v-if="!canManage" class="readonly-banner">
              <ShieldAlert :size="14" class="flex-none text-[#f59e0b]" />
              <span>当前连接非 root 且未配置免密 sudo，系统级服务仅支持只读查看。</span>
            </div>

            <!-- Compact Metrics Grid -->
            <div class="metrics-grid">
              <div class="metric-tile">
                <span class="metric-label">主进程 PID</span>
                <button
                  v-if="detail?.mainPid"
                  type="button"
                  class="metric-link"
                  @click="emit('openProcess', detail.mainPid)"
                >
                  <span>{{ detail.mainPid }}</span>
                  <ArrowUpRight :size="13" />
                </button>
                <strong v-else class="metric-val">—</strong>
              </div>
              <div class="metric-tile">
                <span class="metric-label">内存占用</span>
                <strong class="metric-val">{{ formatMemoryBytes(detail?.memoryCurrentBytes) }}</strong>
              </div>
              <div class="metric-tile">
                <span class="metric-label">任务 / 线程</span>
                <strong class="metric-val">{{ detail?.tasksCurrent ?? '—' }}</strong>
              </div>
              <div class="metric-tile">
                <span class="metric-label">累计 CPU</span>
                <strong class="metric-val">{{ formatCpuDuration(detail?.cpuUsageNsec) }}</strong>
              </div>
            </div>

            <!-- Metadata Card -->
            <div class="detail-card">
              <div v-if="detail?.description || unit.description" class="mb-[10px] text-[12px] leading-relaxed">
                {{ detail?.description || unit.description }}
              </div>
              <dl class="detail-kv">
                <div>
                  <dt>运行用户</dt>
                  <dd>{{ detail?.user || (scope === 'system' ? 'root (默认)' : '当前用户') }}</dd>
                </div>
                <div>
                  <dt>重启策略</dt>
                  <dd class="font-mono">{{ detail?.restartPolicy || 'no' }}</dd>
                </div>
                <div class="col-span-2" v-if="detail?.activeEnterTimestamp">
                  <dt>启动时间</dt>
                  <dd class="font-mono">{{ detail.activeEnterTimestamp }}</dd>
                </div>
                <div class="col-span-2" v-if="detail?.workingDirectory">
                  <dt>工作目录</dt>
                  <dd class="font-mono">{{ detail.workingDirectory }}</dd>
                </div>
                <div class="col-span-2" v-if="detail?.fragmentPath">
                  <dt>Unit 路径</dt>
                  <dd class="flex items-center justify-between gap-[6px]">
                    <span class="truncate font-mono" :title="detail.fragmentPath">
                      {{ detail.fragmentPath }}
                    </span>
                    <button
                      type="button"
                      class="icon-btn"
                      aria-label="复制 Unit 路径"
                      @click="copyText(detail.fragmentPath, 'Unit 路径')"
                    >
                      <Copy :size="12" />
                    </button>
                  </dd>
                </div>
                <div class="col-span-2" v-if="detail?.dropInPaths?.length">
                  <dt>Drop-In 覆盖</dt>
                  <dd class="font-mono text-[11px]">
                    <div v-for="dropIn in detail.dropInPaths" :key="dropIn" class="truncate" :title="dropIn">
                      {{ dropIn }}
                    </div>
                  </dd>
                </div>
              </dl>

              <div v-if="detail?.execStart" class="code-box mt-[10px]">
                <div class="mb-[4px] flex items-center justify-between gap-[6px]">
                  <span class="flex items-center gap-[4px] text-[11px] opacity-65">
                    <Terminal :size="12" />
                    ExecStart
                  </span>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="复制启动命令"
                    @click="copyText(detail.execStart, '启动命令')"
                  >
                    <Copy :size="12" />
                  </button>
                </div>
                <code class="code-text">{{ detail.execStart }}</code>
              </div>
            </div>
          </div>
        </NSpin>
      </div>

      <!-- Tab 2: Journalctl Logs -->
      <SystemdLogsTab
        v-else-if="activeTab === 'logs'"
        class="min-h-0 flex-1"
        :connection-id="connectionId"
        :unit="unit.name"
        :scope="scope"
        :initial-priority="logPriorityPreset"
      />

      <!-- Tab 3: Unit File -->
      <div v-else class="flex min-h-0 flex-1 flex-col">
        <div class="unit-file-toolbar">
          <span
            class="truncate font-mono text-[11px] opacity-75"
            :title="unitFile?.path || detail?.fragmentPath || ''"
          >
            {{ unitFile?.path || detail?.fragmentPath || '未加载路径' }}
          </span>
          <div class="flex flex-none items-center gap-[6px]">
            <template v-if="editingUnitFile">
              <NCheckbox v-model:checked="reloadAfterSave" size="small">
                <span class="text-[11px]">保存后重载</span>
              </NCheckbox>
              <NButton size="tiny" @click="cancelEditUnitFile">取消</NButton>
              <NButton size="tiny" type="primary" :loading="savingUnitFile" @click="saveUnitFile">
                <template #icon><Save :size="12" /></template>
                保存
              </NButton>
            </template>
            <template v-else>
              <NButton
                v-if="unitFile?.content"
                size="tiny"
                quaternary
                @click="copyText(unitFile.content, 'Unit 配置')"
              >
                <template #icon><Copy :size="12" /></template>
                复制
              </NButton>
              <NButton
                v-if="unitFile?.writable"
                size="tiny"
                secondary
                type="primary"
                @click="startEditUnitFile"
              >
                <template #icon><Pencil :size="12" /></template>
                编辑
              </NButton>
              <NTag v-else-if="unitFile" size="tiny" :bordered="false">只读</NTag>
            </template>
          </div>
        </div>

        <NSpin :show="unitFileLoading" class="min-h-0 flex-1" content-class="h-full">
          <div v-if="unitFileError" class="p-[16px] text-[12px] text-[#dc2626]">
            {{ unitFileError }}
          </div>
          <textarea
            v-else-if="editingUnitFile"
            v-model="unitDraft"
            class="unit-editor app-scrollbar"
            spellcheck="false"
            aria-label="编辑 Unit 文件内容"
          />
          <pre v-else-if="unitFile" class="unit-viewer app-scrollbar">{{ unitFile.content }}</pre>
        </NSpin>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.systemd-inspector {
  border-left: 1px solid var(--app-border-subtle);
  background: rgba(248, 250, 252, 0.52);
}

.systemd-inspector.is-dark {
  background: rgba(15, 23, 42, 0.42);
}

.inspector-hero {
  flex: 0 0 auto;
  padding: 15px 16px 0;
  border-bottom: 1px solid var(--app-border-subtle);
}

.inspector-unit-base {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.2;
}

.inspector-unit-suffix {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: var(--app-text-secondary);
}

.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.status-badge.tone-success {
  background: rgba(34, 197, 94, 0.14);
  color: #15803d;
}
.is-dark .status-badge.tone-success {
  color: #4ade80;
}
.status-badge.tone-success .status-dot {
  background: #22c55e;
}

.status-badge.tone-error {
  background: rgba(239, 68, 68, 0.14);
  color: #b91c1c;
}
.is-dark .status-badge.tone-error {
  color: #f87171;
}
.status-badge.tone-error .status-dot {
  background: #ef4444;
}

.status-badge.tone-warning {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}
.is-dark .status-badge.tone-warning {
  color: #fbbf24;
}
.status-badge.tone-warning .status-dot {
  background: #f59e0b;
}

.status-badge.tone-neutral {
  background: rgba(148, 163, 184, 0.16);
  color: var(--app-text-secondary);
}
.status-badge.tone-neutral .status-dot {
  background: #94a3b8;
}

.inspector-tabs {
  display: flex;
  gap: 4px;
  margin-top: 12px;
}

.inspector-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 11px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--app-text-secondary);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.inspector-tab:hover {
  color: var(--app-text-primary);
}

.inspector-tab.active {
  color: var(--app-primary-color);
  border-bottom-color: var(--app-primary-color);
}

.inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 18px;
}

.failed-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.11);
  color: #b91c1c;
}

.is-dark .failed-banner {
  background: rgba(239, 68, 68, 0.16);
  color: #fca5a5;
}

.readonly-banner {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 12px;
  background: rgba(245, 158, 11, 0.1);
  color: var(--app-text-secondary);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metric-tile {
  display: flex;
  flex-direction: column;
  gap: 3px;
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
}

.metric-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--app-primary-color);
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.metric-link:hover {
  text-decoration: underline;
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
  font-size: 12px;
  font-weight: 500;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.code-box {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.05);
}

.is-dark .code-box {
  background: rgba(2, 6, 23, 0.55);
}

.code-text {
  display: block;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.5;
  word-break: break-all;
  user-select: text;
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

.unit-file-toolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.unit-viewer,
.unit-editor {
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 12px 14px;
  border: 0;
  outline: none;
  resize: none;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.58;
  color: var(--app-text-primary);
  background: rgba(15, 23, 42, 0.04);
  user-select: text;
  overflow: auto;
}

.is-dark .unit-viewer,
.is-dark .unit-editor {
  background: rgba(2, 6, 23, 0.58);
}

.unit-editor {
  box-shadow: inset 0 0 0 1px var(--app-primary-border);
}
</style>
