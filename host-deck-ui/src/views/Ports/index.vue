<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  ArrowDown,
  ArrowUp,
  Box,
  ExternalLink,
  Network,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
} from '@lucide/vue'
import { firewallApi, type FirewallSnapshot } from '@/api/firewall'
import { portForwardApi, type PortForwardRule } from '@/api/port-forward'
import { portApi, type ListeningPort, type ListeningPortSnapshot } from '@/api/ports'
import { processApi } from '@/api/process'
import {
  resolvePortForwardHttpUrl,
  resolvePortForwardTcpAddress,
} from '@/lib/egress-host'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import { useSshStore } from '@/stores/ssh'
import FirewallTab, { type FirewallDraftRule } from './components/FirewallTab.vue'
import PortDetailPanel from './components/PortDetailPanel.vue'
import {
  ensurePortHttpForward,
  filterListeningPorts,
  findMatchingPortForwards,
  formatListeningEndpoint,
  portRowKey,
  resolveForwardTargetHost,
  resolvePortFirewallStatus,
  sortListeningPorts,
  suggestForwardName,
  type PortFilterState,
  type PortSortDirection,
  type PortSortKey,
} from './helpers'

type QuickScope = 'all' | 'exposed' | 'loopback' | 'docker'
type ActiveViewTab = 'ports' | 'firewall'

const sshStore = useSshStore()
const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()

const rootRef = ref<HTMLElement | null>(null)
const { width: containerWidth } = useElementSize(rootRef)
const isWideLayout = computed(() => containerWidth.value === 0 || containerWidth.value >= 920)

const activeView = ref<ActiveViewTab>('ports')
const loading = ref(false)
const firewallLoading = ref(false)
const forwardingKey = ref<string | null>(null)
const killingPid = ref<number | null>(null)
const snapshot = ref<ListeningPortSnapshot | null>(null)
const firewallSnapshot = ref<FirewallSnapshot | null>(null)
const firewallKeyword = ref('')
const firewallDraftRule = ref<FirewallDraftRule | null>(null)
const firewallDraftToken = ref(0)
const forwardRules = ref<PortForwardRule[]>([])
const refreshAt = ref<Date | null>(null)
const selectedKey = ref<string | null>(null)
const narrowInspectorOpen = ref(false)
const sessionConnectionIds = new Set<string>()

const quickScope = ref<QuickScope>('all')
const keyword = ref('')
const protocolFilter = ref<'any' | 'tcp' | 'udp'>('any')
const sortKey = ref<PortSortKey>('port')
const sortDirection = ref<PortSortDirection>('asc')

const hasConnection = computed(() => Boolean(sshStore.connectionId && sshStore.isConnected))
const items = computed(() => snapshot.value?.items ?? [])

const filters = computed<PortFilterState>(() => ({
  keyword: keyword.value,
  protocol: protocolFilter.value,
  exposure:
    quickScope.value === 'exposed'
      ? 'all'
      : quickScope.value === 'loopback'
        ? 'loopback'
        : 'any',
  source: quickScope.value === 'docker' ? 'docker' : 'any',
}))

const visiblePorts = computed(() =>
  sortListeningPorts(
    filterListeningPorts(items.value, filters.value),
    sortKey.value,
    sortDirection.value,
  ),
)

const isFiltered = computed(
  () =>
    quickScope.value !== 'all' ||
    protocolFilter.value !== 'any' ||
    keyword.value.trim().length > 0,
)

const tcpCount = computed(() => items.value.filter((item) => item.protocol === 'tcp').length)
const udpCount = computed(() => items.value.filter((item) => item.protocol === 'udp').length)
const exposedAllCount = computed(
  () => items.value.filter((item) => item.exposure === 'all').length,
)
const loopbackCount = computed(
  () => items.value.filter((item) => item.exposure === 'loopback').length,
)
const dockerPortCount = computed(
  () => items.value.filter((item) => Boolean(item.dockerContainer)).length,
)

const privilegeLabel = computed(() => {
  if (!snapshot.value) return ''
  if (snapshot.value.isRoot) return 'root'
  if (snapshot.value.usedSudo) return 'sudo'
  return '普通用户'
})

const selectedPort = computed(
  () => visiblePorts.value.find((item) => portRowKey(item) === selectedKey.value) ?? null,
)

const selectedForwards = computed(() =>
  selectedPort.value ? findMatchingPortForwards(selectedPort.value, forwardRules.value) : [],
)

const selectedFirewallStatus = computed(() =>
  selectedPort.value ? resolvePortFirewallStatus(selectedPort.value, firewallSnapshot.value) : undefined,
)

const showInspector = computed(
  () => isWideLayout.value || (narrowInspectorOpen.value && selectedPort.value !== null),
)

watch(
  [visiblePorts, isWideLayout],
  ([list, wide]) => {
    if (!list.length) {
      selectedKey.value = null
      narrowInspectorOpen.value = false
      return
    }
    if (selectedKey.value && list.some((item) => portRowKey(item) === selectedKey.value)) {
      return
    }
    selectedKey.value = wide ? portRowKey(list[0]!) : null
  },
  { immediate: true },
)

function toggleSort(nextKey: PortSortKey) {
  if (sortKey.value === nextKey) {
    sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = nextKey
    sortDirection.value = 'asc'
  }
}

function resetFilters() {
  quickScope.value = 'all'
  protocolFilter.value = 'any'
  keyword.value = ''
}

function selectPort(item: ListeningPort) {
  selectedKey.value = portRowKey(item)
  if (!isWideLayout.value) {
    narrowInspectorOpen.value = true
  }
}

function handleListKeydown(event: KeyboardEvent) {
  const list = visiblePorts.value
  if (!list.length) return
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const currentIndex = list.findIndex((item) => portRowKey(item) === selectedKey.value)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const nextIndex =
    currentIndex === -1
      ? 0
      : Math.max(0, Math.min(list.length - 1, currentIndex + delta))
  selectedKey.value = portRowKey(list[nextIndex]!)
}

function exposureMeta(exposure: ListeningPort['exposure']) {
  if (exposure === 'all') {
    return { label: '全网卡', tone: 'warning' as const }
  }
  if (exposure === 'loopback') {
    return { label: '仅本机', tone: 'info' as const }
  }
  return { label: '指定网卡', tone: 'neutral' as const }
}

function formatRefreshAt(value: Date | null) {
  if (!value) return '尚未刷新'
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
}

function matchedForwardsFor(item: ListeningPort) {
  return findMatchingPortForwards(item, forwardRules.value)
}

function runningHttpForwardFor(item: ListeningPort) {
  return (
    matchedForwardsFor(item).find(
      (rule) => rule.protocol === 'http' && rule.status === 'running' && Boolean(rule.accessPath),
    ) ?? null
  )
}

function runningTcpForwardFor(item: ListeningPort) {
  return (
    matchedForwardsFor(item).find(
      (rule) => rule.protocol === 'tcp' && rule.status === 'running',
    ) ?? null
  )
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

function openDockerContainer(containerName: string) {
  const nextProps = {
    initialTab: 'containers',
    initialContainerKeyword: containerName,
    focusToken: Date.now(),
  }
  const windowId = desktopStore.openWindow('docker', nextProps)
  if (windowId) {
    desktopStore.updateWindowProps(windowId, nextProps)
  }
}

function openTcpForwardDraft(item: ListeningPort) {
  const nextProps = {
    draftForward: {
      protocol: 'tcp' as const,
      name: suggestForwardName(item),
      remoteHost: resolveForwardTargetHost(item),
      remotePort: item.port,
      localPort: item.port >= 1024 ? item.port : 8081,
    },
    focusToken: Date.now(),
  }
  const windowId = desktopStore.openWindow('port-forward', nextProps)
  if (windowId) {
    desktopStore.updateWindowProps(windowId, nextProps)
  }
}

function openHttpForwardRule(rule: PortForwardRule) {
  if (!rule.accessPath) return
  const url = resolvePortForwardHttpUrl(rule.accessPath, settingsStore.customEgressIp)
  window.open(url, '_blank', 'noopener,noreferrer')
}

async function handleCreateHttpForward(item: ListeningPort) {
  const connectionId = sshStore.connectionId
  if (!connectionId) {
    getUiApi().message.warning('请先连接 SSH。')
    return
  }

  const key = portRowKey(item)
  forwardingKey.value = key
  try {
    const rule = await ensurePortHttpForward(connectionId, item)
    const idx = forwardRules.value.findIndex((existing) => existing.id === rule.id)
    if (idx === -1) {
      forwardRules.value.unshift(rule)
    } else {
      forwardRules.value[idx] = rule
    }
    if (rule.accessPath) {
      openHttpForwardRule(rule)
      getUiApi().message.success(`已就绪 HTTP 转发：${rule.name}`)
    } else {
      getUiApi().message.success(`已创建端口转发：${rule.name}`)
    }
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '创建 HTTP 转发失败。')
  } finally {
    forwardingKey.value = null
  }
}

function confirmKillProcess(item: ListeningPort) {
  if (!sshStore.connectionId || item.pid === null) return

  const targetLabel = item.processName ? `${item.processName} (PID ${item.pid})` : `PID ${item.pid}`
  getUiApi().dialog.warning({
    title: '结束占用进程',
    content: `确认结束监听 ${formatListeningEndpoint(item)} 的进程 ${targetLabel}？${item.command ? `\n${item.command}` : ''}`,
    positiveText: 'Kill',
    negativeText: '取消',
    onPositiveClick: async () => {
      const connectionId = sshStore.connectionId
      if (!connectionId || item.pid === null) return
      killingPid.value = item.pid
      try {
        await processApi.kill(connectionId, item.pid)
        getUiApi().message.success(`已向 PID ${item.pid} 发送结束信号。`)
        await fetchPorts()
      } catch (error) {
        getUiApi().message.error(error instanceof Error ? error.message : '结束进程失败。')
      } finally {
        killingPid.value = null
      }
    },
  })
}

function handleAllowPortInFirewall(item: ListeningPort) {
  firewallKeyword.value = String(item.port)
  firewallDraftRule.value = {
    port: String(item.port),
    protocol: item.protocol,
    action: 'allow',
    comment: suggestForwardName(item),
  }
  firewallDraftToken.value = Date.now()
  activeView.value = 'firewall'
  narrowInspectorOpen.value = false
}

function handleInspectPortInFirewall(item: ListeningPort) {
  firewallKeyword.value = String(item.port)
  activeView.value = 'firewall'
  narrowInspectorOpen.value = false
}

async function fetchFirewall(zone?: string) {
  const connectionId = sshStore.connectionId
  if (!connectionId) return
  firewallLoading.value = true
  sessionConnectionIds.add(connectionId)
  try {
    firewallSnapshot.value = await firewallApi.status(connectionId, zone)
  } catch {
    // Keep port inspection functional even if firewall probing fails.
  } finally {
    firewallLoading.value = false
  }
}

async function fetchPorts() {
  const connectionId = sshStore.connectionId
  if (!connectionId) {
    getUiApi().message.warning('请先连接 SSH。')
    return
  }

  loading.value = true
  sessionConnectionIds.add(connectionId)
  try {
    const [portSnapshot, rules, fwSnapshot] = await Promise.all([
      portApi.list(connectionId),
      portForwardApi.list().catch(() => [] as PortForwardRule[]),
      firewallApi.status(connectionId, firewallSnapshot.value?.activeZone ?? undefined).catch(() => null),
    ])
    snapshot.value = portSnapshot
    forwardRules.value = rules
    if (fwSnapshot) {
      firewallSnapshot.value = fwSnapshot
    }
    refreshAt.value = new Date()
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '加载端口占用失败。')
  } finally {
    loading.value = false
  }
}

function handleRefreshActive() {
  if (activeView.value === 'firewall') {
    void fetchFirewall(firewallSnapshot.value?.activeZone ?? undefined)
  } else {
    void fetchPorts()
  }
}

onMounted(() => {
  if (hasConnection.value) {
    void fetchPorts()
  }
})

onBeforeUnmount(() => {
  for (const connectionId of sessionConnectionIds) {
    void portApi.closeSession(connectionId).catch(() => undefined)
    void firewallApi.closeSession(connectionId).catch(() => undefined)
  }
})
</script>

<template>
  <div
    ref="rootRef"
    class="ports-view flex h-full min-h-0 flex-col overflow-hidden"
    :class="{ 'is-dark': settingsStore.isDark }"
  >
    <!-- Unified Header Bar -->
    <header class="ports-header">
      <div class="flex min-w-0 flex-wrap items-center gap-[12px]">
        <div class="flex items-center gap-[10px]">
          <div class="ports-title-icon">
            <Shield v-if="activeView === 'firewall'" :size="18" />
            <Network v-else :size="18" />
          </div>
          <div class="view-switcher" role="tablist" aria-label="网络与防火墙视图">
            <button
              type="button"
              role="tab"
              class="view-tab-btn"
              :class="{ active: activeView === 'ports' }"
              :aria-selected="activeView === 'ports'"
              @click="activeView = 'ports'"
            >
              端口占用
            </button>
            <button
              type="button"
              role="tab"
              class="view-tab-btn"
              :class="{ active: activeView === 'firewall' }"
              :aria-selected="activeView === 'firewall'"
              @click="activeView = 'firewall'"
            >
              <span>防火墙</span>
              <i
                v-if="firewallSnapshot?.active"
                class="fw-live-dot"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <nav v-if="activeView === 'ports'" class="scope-pills" aria-label="监听范围筛选">
          <button
            type="button"
            class="scope-pill"
            :class="{ active: quickScope === 'all' }"
            :aria-pressed="quickScope === 'all'"
            @click="quickScope = 'all'"
          >
            <span>全部</span>
            <strong>{{ items.length }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-warning"
            :class="{ active: quickScope === 'exposed' }"
            :aria-pressed="quickScope === 'exposed'"
            @click="quickScope = quickScope === 'exposed' ? 'all' : 'exposed'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>全网卡</span>
            <strong>{{ exposedAllCount }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-info"
            :class="{ active: quickScope === 'loopback' }"
            :aria-pressed="quickScope === 'loopback'"
            @click="quickScope = quickScope === 'loopback' ? 'all' : 'loopback'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>仅本机</span>
            <strong>{{ loopbackCount }}</strong>
          </button>
          <button
            type="button"
            class="scope-pill tone-docker"
            :class="{ active: quickScope === 'docker' }"
            :aria-pressed="quickScope === 'docker'"
            @click="quickScope = quickScope === 'docker' ? 'all' : 'docker'"
          >
            <i class="scope-dot" aria-hidden="true" />
            <span>容器</span>
            <strong>{{ dockerPortCount }}</strong>
          </button>
        </nav>
      </div>

      <div class="flex flex-wrap items-center justify-end gap-[8px]">
        <template v-if="activeView === 'ports'">
          <div class="proto-segment" role="group" aria-label="协议筛选">
            <button
              type="button"
              class="proto-btn"
              :class="{ active: protocolFilter === 'any' }"
              @click="protocolFilter = 'any'"
            >
              全部
            </button>
            <button
              type="button"
              class="proto-btn"
              :class="{ active: protocolFilter === 'tcp' }"
              @click="protocolFilter = 'tcp'"
            >
              TCP
            </button>
            <button
              type="button"
              class="proto-btn"
              :class="{ active: protocolFilter === 'udp' }"
              @click="protocolFilter = 'udp'"
            >
              UDP
            </button>
          </div>

          <NInput
            v-model:value="keyword"
            :clearable="Boolean(keyword)"
            size="small"
            class="ports-search"
            placeholder="端口 / 进程 / 容器"
          >
            <template #prefix>
              <Search :size="14" class="opacity-55" />
            </template>
          </NInput>
        </template>

        <NTooltip>
          <template #trigger>
            <NButton
              circle
              secondary
              size="small"
              :loading="activeView === 'firewall' ? firewallLoading : loading"
              :disabled="!hasConnection"
              aria-label="刷新"
              @click="handleRefreshActive"
            >
              <template #icon><RefreshCw :size="15" /></template>
            </NButton>
          </template>
          刷新
        </NTooltip>
      </div>
    </header>

    <!-- Firewall Workspace -->
    <FirewallTab
      v-if="activeView === 'firewall'"
      class="min-h-0 flex-1"
      :connection-id="sshStore.connectionId"
      :snapshot="firewallSnapshot"
      :loading="firewallLoading"
      :initial-keyword="firewallKeyword"
      :draft-rule="firewallDraftRule"
      :draft-token="firewallDraftToken"
      @refresh="(zone) => fetchFirewall(zone)"
      @updated="(next) => (firewallSnapshot = next)"
    />

    <!-- Main Master-Detail Workspace -->
    <div v-else class="ports-workspace relative flex min-h-0 flex-1 overflow-hidden">
      <section class="flex min-w-0 flex-1 flex-col overflow-hidden" aria-label="监听端口列表">
        <!-- Sticky Column Header -->
        <div class="ports-list-head" role="row">
          <button type="button" class="col-head col-port" @click="toggleSort('port')">
            <span>端口 / 地址</span>
            <ArrowUp v-if="sortKey === 'port' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'port' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-exposure" @click="toggleSort('exposure')">
            <span>范围</span>
            <ArrowUp v-if="sortKey === 'exposure' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'exposure' && sortDirection === 'desc'" :size="12" />
          </button>
          <button type="button" class="col-head col-owner" @click="toggleSort('owner')">
            <span>归属进程 / 容器</span>
            <ArrowUp v-if="sortKey === 'owner' && sortDirection === 'asc'" :size="12" />
            <ArrowDown v-else-if="sortKey === 'owner' && sortDirection === 'desc'" :size="12" />
          </button>
          <div class="col-head col-forward justify-end">
            <span>转发</span>
          </div>
        </div>

        <NSpin :show="loading" class="min-h-0 flex-1" content-class="h-full">
          <div
            v-if="visiblePorts.length"
            class="ports-list-body app-scrollbar h-full overflow-y-auto"
            role="listbox"
            tabindex="0"
            @keydown="handleListKeydown"
          >
            <div
              v-for="item in visiblePorts"
              :key="portRowKey(item)"
              class="port-row"
              :class="{ selected: selectedKey === portRowKey(item) }"
              role="option"
              :aria-selected="selectedKey === portRowKey(item)"
              @click="selectPort(item)"
            >
              <!-- Port & Address -->
              <div class="col-port min-w-0">
                <div class="flex items-center gap-[6px]">
                  <span class="port-num">:{{ item.port }}</span>
                  <span class="proto-chip" :class="item.protocol">{{ item.protocol.toUpperCase() }}</span>
                  <span v-if="item.ipVersion === 6" class="v6-chip">v6</span>
                </div>
                <div class="port-addr truncate" :title="formatListeningEndpoint(item)">
                  {{ item.address }}
                </div>
              </div>

              <!-- Exposure -->
              <div class="col-exposure">
                <span class="exposure-pill" :class="`tone-${exposureMeta(item.exposure).tone}`">
                  <i class="exposure-dot" aria-hidden="true" />
                  <span>{{ exposureMeta(item.exposure).label }}</span>
                </span>
              </div>

              <!-- Owner -->
              <div class="col-owner min-w-0">
                <div v-if="item.dockerContainer" class="flex items-center gap-[6px] min-w-0">
                  <span class="docker-badge">
                    <Box :size="12" />
                    <span class="truncate">{{ item.dockerContainer.name }}</span>
                  </span>
                  <span class="owner-meta font-mono">→ :{{ item.dockerContainer.containerPort }}</span>
                </div>
                <div v-else-if="item.pid !== null" class="flex items-center gap-[6px] min-w-0">
                  <span class="owner-name truncate">{{ item.processName || `PID ${item.pid}` }}</span>
                  <span class="owner-meta font-mono">#{{ item.pid }}</span>
                  <span v-if="item.user" class="owner-meta truncate">{{ item.user }}</span>
                </div>
                <div v-else class="owner-limited">
                  <ShieldAlert :size="12" />
                  <span>权限受限</span>
                </div>

                <div
                  v-if="item.dockerContainer"
                  class="owner-sub truncate"
                  :title="item.dockerContainer.image"
                >
                  {{ item.dockerContainer.image }}
                </div>
                <div
                  v-else-if="item.command"
                  class="owner-sub truncate"
                  :title="item.command"
                >
                  {{ item.command }}
                </div>
              </div>

              <!-- Forward Status / Quick Action -->
              <div class="col-forward flex items-center justify-end gap-[6px]" @click.stop>
                <button
                  v-if="runningHttpForwardFor(item)"
                  type="button"
                  class="forward-live-pill"
                  @click="openHttpForwardRule(runningHttpForwardFor(item)!)"
                >
                  <span>HTTP</span>
                  <ExternalLink :size="11" />
                </button>
                <span
                  v-else-if="runningTcpForwardFor(item)"
                  class="forward-tcp-pill"
                  :title="
                    resolvePortForwardTcpAddress(
                      runningTcpForwardFor(item)!.bindHost,
                      runningTcpForwardFor(item)!.localPort,
                      settingsStore.customEgressIp,
                    )
                  "
                >
                  TCP :{{ runningTcpForwardFor(item)!.localPort }}
                </span>
                <NButton
                  v-else-if="item.protocol === 'tcp'"
                  class="row-quick-btn"
                  size="tiny"
                  tertiary
                  type="primary"
                  :disabled="!hasConnection"
                  :loading="forwardingKey === portRowKey(item)"
                  @click="handleCreateHttpForward(item)"
                >
                  HTTP 转发
                </NButton>
                <span v-else class="text-[12px] opacity-35">—</span>
              </div>
            </div>
          </div>

          <div
            v-else-if="!loading"
            class="flex h-full flex-col items-center justify-center gap-[10px] p-[24px] text-center"
          >
            <Network :size="30" :stroke-width="1.5" class="opacity-35" />
            <div class="text-[13px] opacity-70">
              {{ isFiltered ? '没有匹配的监听端口' : '暂无监听端口数据' }}
            </div>
            <NButton v-if="isFiltered" size="small" secondary @click="resetFilters">
              重置筛选
            </NButton>
          </div>
        </NSpin>
      </section>

      <!-- Wide Layout Inspector -->
      <PortDetailPanel
        v-if="isWideLayout"
        class="w-[324px] flex-none"
        :port="selectedPort"
        :matched-forwards="selectedForwards"
        :firewall-status="selectedFirewallStatus"
        :firewall-backend="firewallSnapshot?.backend"
        :firewall-can-manage="firewallSnapshot?.canManage"
        :has-connection="hasConnection"
        :forwarding="selectedPort ? forwardingKey === portRowKey(selectedPort) : false"
        :killing="selectedPort ? killingPid === selectedPort.pid : false"
        @open-process="openProcessWindow"
        @open-docker="openDockerContainer"
        @create-http-forward="handleCreateHttpForward"
        @open-http-forward="openHttpForwardRule"
        @open-tcp-forward="openTcpForwardDraft"
        @kill-process="confirmKillProcess"
        @allow-in-firewall="handleAllowPortInFirewall"
        @inspect-firewall="handleInspectPortInFirewall"
      />

      <!-- Narrow Layout Overlay Inspector -->
      <Transition name="inspector-slide">
        <div
          v-if="!isWideLayout && showInspector"
          class="inspector-backdrop"
          @click="narrowInspectorOpen = false"
        >
          <PortDetailPanel
            class="inspector-drawer"
            closable
            :port="selectedPort"
            :matched-forwards="selectedForwards"
            :firewall-status="selectedFirewallStatus"
            :firewall-backend="firewallSnapshot?.backend"
            :firewall-can-manage="firewallSnapshot?.canManage"
            :has-connection="hasConnection"
            :forwarding="selectedPort ? forwardingKey === portRowKey(selectedPort) : false"
            :killing="selectedPort ? killingPid === selectedPort.pid : false"
            @click.stop
            @close="narrowInspectorOpen = false"
            @open-process="openProcessWindow"
            @open-docker="openDockerContainer"
            @create-http-forward="handleCreateHttpForward"
            @open-http-forward="openHttpForwardRule"
            @open-tcp-forward="openTcpForwardDraft"
            @kill-process="confirmKillProcess"
            @allow-in-firewall="handleAllowPortInFirewall"
            @inspect-firewall="handleInspectPortInFirewall"
          />
        </div>
      </Transition>
    </div>

    <!-- Compact Status Bar -->
    <footer class="ports-statusbar">
      <div class="flex min-w-0 items-center gap-[12px]">
        <span class="truncate">
          <template v-if="isFiltered">
            显示 {{ visiblePorts.length }} / {{ items.length }} 项
          </template>
          <template v-else>
            共 {{ items.length }} 个端口（TCP {{ tcpCount }} · UDP {{ udpCount }}）
          </template>
        </span>
        <span
          v-if="snapshot?.processVisibilityLimited"
          class="status-warning truncate"
          title="当前 SSH 用户非 root 且未配置免密 sudo，部分其他用户进程 PID 不可见"
        >
          <ShieldAlert :size="12" class="flex-none" />
          <span>部分进程受权限限制不可见</span>
        </span>
      </div>
      <div class="flex flex-none items-center gap-[10px]">
        <span v-if="snapshot" class="font-mono">{{ snapshot.source }} · {{ privilegeLabel }}</span>
        <span>{{ formatRefreshAt(refreshAt) }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.ports-view {
  color: var(--app-text-primary);
  background: transparent;
}

.ports-header {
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

.ports-title-icon {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 9px;
  color: #0284c7;
  background: rgba(14, 165, 233, 0.14);
}

.is-dark .ports-title-icon {
  color: #38bdf8;
  background: rgba(14, 165, 233, 0.18);
}

.view-switcher {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 9px;
  background: rgba(148, 163, 184, 0.14);
}

.view-tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--app-text-secondary);
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.view-tab-btn.active {
  background: var(--app-surface-elevated);
  color: var(--app-text-primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.fw-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #22c55e;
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
  background: currentColor;
}

.scope-pill.tone-warning .scope-dot {
  background: #f59e0b;
}

.scope-pill.tone-info .scope-dot {
  background: #3b82f6;
}

.scope-pill.tone-docker .scope-dot {
  background: #10b981;
}

.proto-segment {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: rgba(148, 163, 184, 0.14);
}

.proto-btn {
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
  transition: background-color 0.15s ease, color 0.15s ease;
}

.proto-btn.active {
  background: var(--app-surface-elevated);
  color: var(--app-text-primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.ports-search {
  width: 236px;
}

.ports-list-head {
  display: grid;
  grid-template-columns: 172px 92px minmax(180px, 1fr) 108px;
  align-items: center;
  gap: 12px;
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

.col-head.col-forward {
  cursor: default;
}

.col-head:not(.col-forward):hover {
  color: var(--app-text-primary);
}

.ports-list-body:focus {
  outline: none;
}

.port-row {
  position: relative;
  display: grid;
  grid-template-columns: 172px 92px minmax(180px, 1fr) 108px;
  align-items: center;
  gap: 12px;
  min-height: 58px;
  padding: 9px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.port-row:hover {
  background: rgba(148, 163, 184, 0.08);
}

.port-row.selected {
  background: var(--app-primary-soft);
}

.port-row.selected::before {
  content: '';
  position: absolute;
  top: 6px;
  bottom: 6px;
  left: 4px;
  width: 3px;
  border-radius: 3px;
  background: var(--app-primary-color);
}

.port-num {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.proto-chip {
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.proto-chip.tcp {
  background: rgba(37, 99, 235, 0.12);
  color: #2563eb;
}

.is-dark .proto-chip.tcp {
  background: rgba(59, 130, 246, 0.2);
  color: #60a5fa;
}

.proto-chip.udp {
  background: rgba(148, 163, 184, 0.18);
  color: var(--app-text-secondary);
}

.v6-chip {
  padding: 0 4px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(148, 163, 184, 0.16);
  color: var(--app-text-secondary);
}

.port-addr {
  margin-top: 2px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--app-text-secondary);
}

.exposure-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.exposure-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.exposure-pill.tone-warning {
  color: #b45309;
}

.is-dark .exposure-pill.tone-warning {
  color: #fbbf24;
}

.exposure-pill.tone-warning .exposure-dot {
  background: #f59e0b;
}

.exposure-pill.tone-info {
  color: #1d4ed8;
}

.is-dark .exposure-pill.tone-info {
  color: #60a5fa;
}

.exposure-pill.tone-info .exposure-dot {
  background: #3b82f6;
}

.exposure-pill.tone-neutral {
  color: var(--app-text-secondary);
}

.exposure-pill.tone-neutral .exposure-dot {
  background: #94a3b8;
}

.docker-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
  padding: 1px 7px;
  border-radius: 6px;
  background: rgba(16, 185, 129, 0.14);
  color: #047857;
  font-size: 12px;
  font-weight: 600;
}

.is-dark .docker-badge {
  background: rgba(16, 185, 129, 0.18);
  color: #34d399;
}

.owner-name {
  font-size: 13px;
  font-weight: 600;
}

.owner-meta {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--app-text-secondary);
}

.owner-sub {
  margin-top: 2px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--app-text-secondary);
  opacity: 0.85;
}

.owner-limited {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--app-text-secondary);
  opacity: 0.78;
}

.forward-live-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: rgba(34, 197, 94, 0.16);
  color: #15803d;
  font-size: 11px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.is-dark .forward-live-pill {
  background: rgba(34, 197, 94, 0.2);
  color: #4ade80;
}

.forward-live-pill:hover {
  background: rgba(34, 197, 94, 0.26);
}

.forward-tcp-pill {
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(34, 197, 94, 0.14);
  color: #15803d;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.is-dark .forward-tcp-pill {
  color: #4ade80;
}

.row-quick-btn {
  opacity: 0.75;
  transition: opacity 0.14s ease;
}

.port-row:hover .row-quick-btn,
.port-row.selected .row-quick-btn {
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
  width: min(340px, 90%);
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

.ports-statusbar {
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

@media (max-width: 720px) {
  .ports-list-head,
  .port-row {
    grid-template-columns: 148px 76px minmax(120px, 1fr) 86px;
    gap: 8px;
    padding-left: 12px;
    padding-right: 12px;
  }

  .ports-search {
    width: 170px;
  }
}
</style>
