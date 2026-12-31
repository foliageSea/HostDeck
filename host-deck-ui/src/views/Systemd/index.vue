<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  ArrowDown,
  ArrowUp,
  Cog,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  ShieldAlert,
} from '@lucide/vue'
import {
  systemdApi,
  type SystemdAction,
  type SystemdScope,
  type SystemdUnitDetail,
  type SystemdUnitSnapshot,
  type SystemdUnitSummary,
} from '@/api/systemd'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import { useSshStore } from '@/stores/ssh'
import SystemdDetailPanel from './components/SystemdDetailPanel.vue'
import {
  filterSystemdUnits,
  serviceStatusMeta,
  sortSystemdUnits,
  splitServiceName,
  unitFileStateMeta,
  type SystemdQuickFilter,
  type SystemdSortDirection,
  type SystemdSortKey,
} from './helpers'

const sshStore = useSshStore()
const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()

const rootRef = ref<HTMLElement | null>(null)
const { width: containerWidth } = useElementSize(rootRef)
const isWideLayout = computed(() => containerWidth.value === 0 || containerWidth.value >= 1020)

const scope = ref<SystemdScope>('system')
const quickFilter = ref<SystemdQuickFilter>('all')
const keyword = ref('')
const sortKey = ref<SystemdSortKey>('status')
const sortDirection = ref<SystemdSortDirection>('asc')

const loading = ref(false)
const daemonReloading = ref(false)
const snapshot = ref<SystemdUnitSnapshot | null>(null)
const refreshAt = ref<Date | null>(null)

const selectedName = ref<string | null>(null)
const narrowInspectorOpen = ref(false)
const detail = ref<SystemdUnitDetail | null>(null)
const detailLoading = ref(false)
const actionLoading = ref<SystemdAction | null>(null)
const rowActionName = ref<string | null>(null)
const sessionConnectionIds = new Set<string>()
let detailRequestId = 0

const hasConnection = computed(() => Boolean(sshStore.connectionId && sshStore.isConnected))
const items = computed(() => snapshot.value?.items ?? [])
const canManage = computed(() => snapshot.value?.canManage ?? false)

const visibleUnits = computed(() =>
  sortSystemdUnits(
    filterSystemdUnits(items.value, { keyword: keyword.value, quick: quickFilter.value }),
    sortKey.value,
    sortDirection.value,
  ),
)

const isFiltered = computed(
  () => quickFilter.value !== 'all' || keyword.value.trim().length > 0,
)

const activeCount = computed(() => items.value.filter((item) => item.activeState === 'active').length)
const failedCount = computed(() => items.value.filter((item) => item.activeState === 'failed').length)
const enabledCount = computed(
  () => items.value.filter((item) => item.unitFileState.startsWith('enabled')).length,
)

const privilegeLabel = computed(() => {
  if (!snapshot.value) return ''
  if (scope.value === 'user') return 'user'
  if (snapshot.value.isRoot) return 'root'
  if (snapshot.value.usedSudo) return 'sudo'
  return '只读'
})

const selectedUnit = computed(
  () => visibleUnits.value.find((item) => item.name === selectedName.value) ?? null,
)

const showInspector = computed(
  () => isWideLayout.value || (narrowInspectorOpen.value && selectedUnit.value !== null),
)

watch(
  [visibleUnits, isWideLayout],
  ([list, wide]) => {
    if (!list.length) {
      selectedName.value = null
      detail.value = null
      narrowInspectorOpen.value = false
      return
    }
    if (selectedName.value && list.some((item) => item.name === selectedName.value)) {
      return
    }
    selectedName.value = wide ? list[0]!.name : null
  },
  { immediate: true },
)

watch(
  () => [selectedName.value, scope.value] as const,
  ([name]) => {
    if (!name) {
      detail.value = null
      return
    }
    void fetchDetail(name)
  },
)

function toggleSort(nextKey: SystemdSortKey) {
  if (sortKey.value === nextKey) {
    sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = nextKey
    sortDirection.value = 'asc'
  }
}

function resetFilters() {
  quickFilter.value = 'all'
  keyword.value = ''
}

function switchScope(nextScope: SystemdScope) {
  if (scope.value === nextScope) return
  scope.value = nextScope
  selectedName.value = null
  detail.value = null
  narrowInspectorOpen.value = false
  void fetchServices()
}

function selectUnit(item: SystemdUnitSummary) {
  selectedName.value = item.name
  if (!isWideLayout.value) {
    narrowInspectorOpen.value = true
  }
}

function handleListKeydown(event: KeyboardEvent) {
  const list = visibleUnits.value
  if (!list.length) return
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const currentIndex = list.findIndex((item) => item.name === selectedName.value)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const nextIndex =
    currentIndex === -1
      ? 0
      : Math.max(0, Math.min(list.length - 1, currentIndex + delta))
  selectedName.value = list[nextIndex]!.name
}

function formatRefreshAt(value: Date | null) {
  if (!value) return '尚未刷新'
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
}

function openProcessWindow(pid: number) {
  const nextProps = {
    initialKeyword: String(pid),
    focusToken: Date.now(),
  }
  const windowId = desktopStore.openWindow('processes', nextProps)
  if (windowId) {
    desktopStore.updateWindowProps(windowId, nextProps)
  }
}

function applyDetailToSummary(updated: SystemdUnitDetail) {
  if (!snapshot.value) return
  const index = snapshot.value.items.findIndex((item) => item.name === updated.name)
  if (index === -1) return
  const current = snapshot.value.items[index]!
  snapshot.value.items[index] = {
    ...current,
    loadState: updated.loadState,
    activeState: updated.activeState,
    subState: updated.subState,
    unitFileState: updated.unitFileState,
    description: updated.description || current.description,
  }
}

async function fetchServices() {
  const connectionId = sshStore.connectionId
  if (!connectionId) {
    getUiApi().message.warning('请先连接 SSH。')
    return
  }

  loading.value = true
  sessionConnectionIds.add(connectionId)
  try {
    snapshot.value = await systemdApi.list(connectionId, scope.value)
    refreshAt.value = new Date()
    if (selectedName.value && snapshot.value.available) {
      void fetchDetail(selectedName.value)
    }
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '加载 systemd 服务失败。')
  } finally {
    loading.value = false
  }
}

async function fetchDetail(unitName: string) {
  const connectionId = sshStore.connectionId
  if (!connectionId) return
  const reqId = ++detailRequestId
  detailLoading.value = true
  try {
    const result = await systemdApi.detail(connectionId, unitName, scope.value)
    if (reqId !== detailRequestId) return
    detail.value = result
    applyDetailToSummary(result)
  } catch (error) {
    if (reqId !== detailRequestId) return
    getUiApi().message.error(error instanceof Error ? error.message : '加载服务详情失败。')
  } finally {
    if (reqId === detailRequestId) {
      detailLoading.value = false
    }
  }
}

const actionLabels: Record<SystemdAction, string> = {
  start: '启动',
  stop: '停止',
  restart: '重启',
  reload: '重载',
  enable: '启用开机自启',
  disable: '关闭开机自启',
}

async function executeAction(unit: SystemdUnitSummary, action: SystemdAction) {
  const connectionId = sshStore.connectionId
  if (!connectionId) {
    getUiApi().message.warning('请先连接 SSH。')
    return
  }

  actionLoading.value = action
  rowActionName.value = unit.name
  try {
    const updated = await systemdApi.action(connectionId, unit.name, action, scope.value)
    if (selectedName.value === unit.name) {
      detail.value = updated
    }
    applyDetailToSummary(updated)
    getUiApi().message.success(`已对 ${unit.name} 执行${actionLabels[action]}`)
  } catch (error) {
    getUiApi().message.error(
      error instanceof Error ? error.message : `${actionLabels[action]}服务失败。`,
    )
  } finally {
    actionLoading.value = null
    rowActionName.value = null
  }
}

function requestServiceAction(unit: SystemdUnitSummary, action: SystemdAction) {
  const isDangerAction = action === 'stop' || action === 'disable'
  if (unit.isCritical && (isDangerAction || action === 'restart')) {
    getUiApi().dialog.error({
      title: '高危关键服务操作确认',
      content: `${unit.name} 属于关键系统服务，执行「${actionLabels[action]}」可能导致当前 SSH 断开或网络失联。确认继续吗？`,
      positiveText: `确认${actionLabels[action]}`,
      negativeText: '取消',
      onPositiveClick: () => executeAction(unit, action),
    })
    return
  }

  if (action === 'stop') {
    getUiApi().dialog.warning({
      title: '停止服务',
      content: `确认停止服务 ${unit.name}？`,
      positiveText: '停止',
      negativeText: '取消',
      onPositiveClick: () => executeAction(unit, action),
    })
    return
  }

  void executeAction(unit, action)
}

async function handleDaemonReload() {
  const connectionId = sshStore.connectionId
  if (!connectionId) return
  daemonReloading.value = true
  try {
    await systemdApi.daemonReload(connectionId, scope.value)
    getUiApi().message.success('已执行 systemctl daemon-reload')
    await fetchServices()
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '执行 daemon-reload 失败。')
  } finally {
    daemonReloading.value = false
  }
}

onMounted(() => {
  if (hasConnection.value) {
    void fetchServices()
  }
})

onBeforeUnmount(() => {
  for (const connectionId of sessionConnectionIds) {
    void systemdApi.closeSession(connectionId).catch(() => undefined)
  }
})
</script>

<template>
  <div
    ref="rootRef"
    class="systemd-view flex h-full min-h-0 flex-col overflow-hidden"
    :class="{ 'is-dark': settingsStore.isDark }"
  >
    <!-- Unified Header Bar -->
    <header class="sd-header">
      <div class="flex min-w-0 flex-wrap items-center gap-[12px]">
        <div class="flex items-center gap-[10px]">
          <div class="sd-title-icon">
            <Cog :size="18" />
          </div>
          <h1 class="m-0 text-[18px] font-700 leading-tight">服务管理</h1>
        </div>

        <nav v-if="snapshot?.available" class="scope-pills" aria-label="服务状态筛选">
          <button
            type="button"
            class="scope-pill"
            :class="{ active: quickFilter === 'all' }"
            :aria-pressed="quickFilter === 'all'"
            @click="quickFilter = 'all'"
          >
            <span>全部</span>
            <strong>{{ items.length }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-success"
            :class="{ active: quickFilter === 'active' }"
            :aria-pressed="quickFilter === 'active'"
            @click="quickFilter = quickFilter === 'active' ? 'all' : 'active'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>运行中</span>
            <strong>{{ activeCount }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-error"
            :class="{ active: quickFilter === 'failed' }"
            :aria-pressed="quickFilter === 'failed'"
            @click="quickFilter = quickFilter === 'failed' ? 'all' : 'failed'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>异常</span>
            <strong>{{ failedCount }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-info"
            :class="{ active: quickFilter === 'enabled' }"
            :aria-pressed="quickFilter === 'enabled'"
            @click="quickFilter = quickFilter === 'enabled' ? 'all' : 'enabled'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>自启</span>
            <strong>{{ enabledCount }}</strong>
          </button>
        </nav>
      </div>

      <div class="flex flex-wrap items-center justify-end gap-[8px]">
        <div class="scope-segment" role="group" aria-label="systemd 作用域">
          <button
            type="button"
            class="seg-btn"
            :class="{ active: scope === 'system' }"
            @click="switchScope('system')"
          >
            系统级
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: scope === 'user' }"
            @click="switchScope('user')"
          >
            用户级
          </button>
        </div>

        <NInput
          v-model:value="keyword"
          :clearable="Boolean(keyword)"
          size="small"
          class="sd-search"
          placeholder="服务名 / 描述"
        >
          <template #prefix>
            <Search :size="14" class="opacity-55" />
          </template>
        </NInput>

        <NTooltip>
          <template #trigger>
            <NButton
              size="small"
              secondary
              :disabled="!hasConnection || !canManage || snapshot?.available === false"
              :loading="daemonReloading"
              @click="handleDaemonReload"
            >
              <template #icon><RotateCw :size="14" /></template>
              重载配置
            </NButton>
          </template>
          执行 systemctl daemon-reload
        </NTooltip>

        <NTooltip>
          <template #trigger>
            <NButton
              circle
              secondary
              size="small"
              :loading="loading"
              :disabled="!hasConnection"
              aria-label="刷新服务列表"
              @click="fetchServices"
            >
              <template #icon><RefreshCw :size="15" /></template>
            </NButton>
          </template>
          刷新
        </NTooltip>
      </div>
    </header>

    <!-- Unavailable State -->
    <div
      v-if="snapshot && !snapshot.available"
      class="flex flex-1 flex-col items-center justify-center p-[24px]"
    >
      <NResult
        status="warning"
        title="Systemd 不可用"
        :description="snapshot.unavailableReason || '当前主机不支持 systemd 服务管理。'"
      >
        <template #footer>
          <NSpace>
            <NButton v-if="scope === 'user'" secondary @click="switchScope('system')">
              切换回系统级
            </NButton>
            <NButton secondary @click="fetchServices">重新检测</NButton>
          </NSpace>
        </template>
      </NResult>
    </div>

    <!-- Main Master-Detail Workspace -->
    <div v-else class="relative flex min-h-0 flex-1 overflow-hidden">
      <section class="flex min-w-0 flex-1 flex-col overflow-hidden" aria-label="服务列表">
        <div class="sd-list-head" role="row">
          <button type="button" class="col-head col-name" @click="toggleSort('name')">
            <span>服务</span>
            <ArrowUp v-if="sortKey === 'name' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'name' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-status" @click="toggleSort('status')">
            <span>状态</span>
            <ArrowUp v-if="sortKey === 'status' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'status' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-autostart" @click="toggleSort('autostart')">
            <span>开机自启</span>
            <ArrowUp v-if="sortKey === 'autostart' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'autostart' && sortDirection === 'desc'" :size="12" />
          </button>
          <div class="col-head col-quick justify-end">
            <span>快捷</span>
          </div>
        </div>

        <NSpin :show="loading" class="min-h-0 flex-1" content-class="h-full">
          <div
            v-if="visibleUnits.length"
            class="sd-list-body app-scrollbar h-full overflow-y-auto"
            role="listbox"
            tabindex="0"
            @keydown="handleListKeydown"
          >
            <div
              v-for="item in visibleUnits"
              :key="item.name"
              class="sd-row"
              :class="{ selected: selectedName === item.name }"
              role="option"
              :aria-selected="selectedName === item.name"
              @click="selectUnit(item)"
            >
              <div class="col-name min-w-0">
                <div class="flex items-center gap-[5px] min-w-0">
                  <span class="unit-base truncate">{{ splitServiceName(item.name).base }}</span>
                  <span class="unit-suffix">{{ splitServiceName(item.name).suffix }}</span>
                  <ShieldAlert
                    v-if="item.isCritical"
                    :size="13"
                    class="flex-none text-[#f59e0b]"
                    title="关键系统服务"
                  />
                </div>
                <div class="unit-desc truncate" :title="item.description">
                  {{ item.description || '—' }}
                </div>
              </div>

              <div class="col-status">
                <span
                  class="row-status-pill"
                  :class="`tone-${serviceStatusMeta(item.activeState, item.subState).tone}`"
                >
                  <i class="row-status-dot" aria-hidden="true" />
                  <span>{{ serviceStatusMeta(item.activeState, item.subState).label }}</span>
                </span>
              </div>

              <div class="col-autostart">
                <span
                  class="autostart-chip"
                  :class="{ enabled: unitFileStateMeta(item.unitFileState).enabled }"
                >
                  {{ unitFileStateMeta(item.unitFileState).label }}
                </span>
              </div>

              <div class="col-quick flex items-center justify-end" @click.stop>
                <NTooltip v-if="item.activeState === 'active'">
                  <template #trigger>
                    <NButton
                      class="row-action-btn"
                      size="tiny"
                      quaternary
                      circle
                      :disabled="!canManage"
                      :loading="rowActionName === item.name"
                      aria-label="重启服务"
                      @click="requestServiceAction(item, 'restart')"
                    >
                      <template #icon><RotateCw :size="13" /></template>
                    </NButton>
                  </template>
                  重启
                </NTooltip>
                <NTooltip v-else>
                  <template #trigger>
                    <NButton
                      class="row-action-btn"
                      size="tiny"
                      quaternary
                      circle
                      type="primary"
                      :disabled="!canManage"
                      :loading="rowActionName === item.name"
                      aria-label="启动服务"
                      @click="requestServiceAction(item, 'start')"
                    >
                      <template #icon><Play :size="13" /></template>
                    </NButton>
                  </template>
                  启动
                </NTooltip>
              </div>
            </div>
          </div>

          <div
            v-else-if="!loading"
            class="flex h-full flex-col items-center justify-center gap-[10px] p-[24px] text-center"
          >
            <Cog :size="30" :stroke-width="1.5" class="opacity-35" />
            <div class="text-[13px] opacity-70">
              {{ isFiltered ? '没有匹配的服务' : '当前作用域下暂无服务' }}
            </div>
            <NButton v-if="isFiltered" size="small" secondary @click="resetFilters">
              重置筛选
            </NButton>
          </div>
        </NSpin>
      </section>

      <!-- Wide Layout Inspector -->
      <SystemdDetailPanel
        v-if="isWideLayout"
        class="w-[450px] flex-none"
        :connection-id="sshStore.connectionId"
        :scope="scope"
        :unit="selectedUnit"
        :detail="detail"
        :detail-loading="detailLoading"
        :can-manage="canManage"
        :action-loading="actionLoading"
        @action="(act) => selectedUnit && requestServiceAction(selectedUnit, act)"
        @open-process="openProcessWindow"
        @unit-saved="() => selectedName && fetchDetail(selectedName)"
      />

      <!-- Narrow Layout Overlay Inspector -->
      <Transition name="inspector-slide">
        <div
          v-if="!isWideLayout && showInspector"
          class="inspector-backdrop"
          @click="narrowInspectorOpen = false"
        >
          <SystemdDetailPanel
            class="inspector-drawer"
            closable
            :connection-id="sshStore.connectionId"
            :scope="scope"
            :unit="selectedUnit"
            :detail="detail"
            :detail-loading="detailLoading"
            :can-manage="canManage"
            :action-loading="actionLoading"
            @click.stop
            @close="narrowInspectorOpen = false"
            @action="(act) => selectedUnit && requestServiceAction(selectedUnit, act)"
            @open-process="openProcessWindow"
            @unit-saved="() => selectedName && fetchDetail(selectedName)"
          />
        </div>
      </Transition>
    </div>

    <!-- Compact Status Bar -->
    <footer class="sd-statusbar">
      <div class="flex min-w-0 items-center gap-[12px]">
        <span class="truncate">
          <template v-if="isFiltered">
            显示 {{ visibleUnits.length }} / {{ items.length }} 项
          </template>
          <template v-else>
            共 {{ items.length }} 个服务（运行 {{ activeCount }} · 异常 {{ failedCount }}）
          </template>
        </span>
        <span v-if="snapshot?.available && !canManage" class="status-warning truncate">
          <ShieldAlert :size="12" class="flex-none" />
          <span>无免密 sudo，系统级服务只读</span>
        </span>
      </div>
      <div class="flex flex-none items-center gap-[10px]">
        <span v-if="snapshot" class="font-mono">
          {{ scope === 'user' ? 'user' : 'system' }} · {{ privilegeLabel }}
        </span>
        <span>{{ formatRefreshAt(refreshAt) }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.systemd-view {
  color: var(--app-text-primary);
  background: transparent;
}

.sd-header {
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

.sd-title-icon {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 9px;
  color: #7c3aed;
  background: rgba(124, 58, 237, 0.14);
}

.is-dark .sd-title-icon {
  color: #a78bfa;
  background: rgba(139, 92, 246, 0.2);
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
.scope-pill.tone-error .scope-dot {
  background: #ef4444;
}
.scope-pill.tone-info .scope-dot {
  background: #3b82f6;
}

.scope-segment {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: rgba(148, 163, 184, 0.14);
}

.seg-btn {
  height: 24px;
  padding: 0 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--app-text-secondary);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
}

.seg-btn.active {
  background: var(--app-surface-elevated);
  color: var(--app-text-primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.sd-search {
  width: 228px;
}

.sd-list-head {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) 98px 76px 52px;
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

.col-head.col-quick {
  cursor: default;
}

.col-head:not(.col-quick):hover {
  color: var(--app-text-primary);
}

.sd-list-body:focus {
  outline: none;
}

.sd-row {
  position: relative;
  display: grid;
  grid-template-columns: minmax(200px, 1fr) 98px 76px 52px;
  align-items: center;
  gap: 10px;
  min-height: 54px;
  padding: 8px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.sd-row:hover {
  background: rgba(148, 163, 184, 0.08);
}

.sd-row.selected {
  background: var(--app-primary-soft);
}

.sd-row.selected::before {
  content: '';
  position: absolute;
  top: 6px;
  bottom: 6px;
  left: 4px;
  width: 3px;
  border-radius: 3px;
  background: var(--app-primary-color);
}

.unit-base {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 600;
}

.unit-suffix {
  flex: 0 0 auto;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--app-text-secondary);
  opacity: 0.65;
}

.unit-desc {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--app-text-secondary);
}

.row-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.row-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.row-status-pill.tone-success {
  color: #15803d;
}
.is-dark .row-status-pill.tone-success {
  color: #4ade80;
}
.row-status-pill.tone-success .row-status-dot {
  background: #22c55e;
}

.row-status-pill.tone-error {
  color: #b91c1c;
}
.is-dark .row-status-pill.tone-error {
  color: #f87171;
}
.row-status-pill.tone-error .row-status-dot {
  background: #ef4444;
}

.row-status-pill.tone-warning {
  color: #b45309;
}
.is-dark .row-status-pill.tone-warning {
  color: #fbbf24;
}
.row-status-pill.tone-warning .row-status-dot {
  background: #f59e0b;
}

.row-status-pill.tone-neutral {
  color: var(--app-text-secondary);
}
.row-status-pill.tone-neutral .row-status-dot {
  background: #94a3b8;
}

.autostart-chip {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 5px;
  font-size: 11px;
  background: rgba(148, 163, 184, 0.14);
  color: var(--app-text-secondary);
}

.autostart-chip.enabled {
  background: rgba(59, 130, 246, 0.12);
  color: #1d4ed8;
  font-weight: 600;
}

.is-dark .autostart-chip.enabled {
  background: rgba(59, 130, 246, 0.2);
  color: #60a5fa;
}

.row-action-btn {
  opacity: 0.55;
  transition: opacity 0.14s ease;
}

.sd-row:hover .row-action-btn,
.sd-row.selected .row-action-btn {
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
  width: min(460px, 92%);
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

.sd-statusbar {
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

.status-warning {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #b45309;
}

.is-dark .status-warning {
  color: #fbbf24;
}
</style>
