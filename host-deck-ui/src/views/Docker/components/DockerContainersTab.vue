<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { portForwardApi, type PortForwardRule } from '@/api/port-forward'
import { Add } from '@vicons/carbon'
import { ArrowDown, ArrowUp, Box, ChevronDown, Ellipsis, LogIn, RefreshCw, Search, Sparkles } from '@lucide/vue'
import { dockerApi, type DockerContainer } from '@/api/docker'
import CopyableText from '@/components/common/CopyableText.vue'
import {
  buildDockerContainerDiagnosePrompt,
  isAbnormalDockerContainer,
  openAiDiagnose,
} from '@/lib/ai-diagnose'
import type { DockerViewController } from '../hooks/useDockerView'
import { getContainerStatusPresentation, parseContainerHostPort } from '../hooks/dockerViewHelpers'
import { useContainerListStats } from '../hooks/useContainerListStats'
import DockerTabToolbar from './DockerTabToolbar.vue'
import { parseDockerHttpPort } from '../hooks/dockerPortForward'
import { resolvePortForwardHttpUrl } from '@/lib/egress-host'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'

const props = defineProps<{
  controller: DockerViewController
}>()

const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()
const diagnosingContainerId = ref<string | null>(null)

const documentVisibility = useDocumentVisibility()
const runningContainerIds = computed(() =>
  props.controller.containers
    .filter((container) => container.state === 'running' && !isPaused(container))
    .map((container) => container.id),
)
const containerStats = useContainerListStats(
  () =>
    props.controller.activeTab === 'containers' && documentVisibility.value === 'visible'
      ? props.controller.activeConnectionId
      : undefined,
  () => runningContainerIds.value,
)

function getUsageBarWidth(percent?: string) {
  const value = Number.parseFloat(percent ?? '')
  return `${Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0}%`
}

function formatNetworkRate(bytesPerSecond?: number) {
  if (bytesPerSecond === undefined) return '—'

  const units = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s', 'TiB/s']
  let size = bytesPerSecond
  let unit = 0
  while (unit < units.length - 1 && size >= 1024) {
    size /= 1024
    unit++
  }
  return `${size.toFixed(size === 0 || size >= 10 ? 0 : 1)} ${units[unit]}`
}

const selectedPortContainer = ref<DockerContainer | null>(null)
const selectedPort = ref('')
const portActionVisible = ref(false)
const creatingForward = ref(false)
const forwardedUrl = ref<string | null>(null)
const checkingForward = ref(false)
const forwardCheckFailed = ref(false)
const existingForward = ref<PortForwardRule | null>(null)
let forwardCheckVersion = 0
const canCreateForward = computed(() => Boolean(parseDockerHttpPort(selectedPort.value)))
const selectedPortUrl = computed(() => props.controller.getContainerPortUrl(selectedPort.value))
const selectedPortPinned = computed(() =>
  props.controller.isContainerPortPinned(selectedPort.value),
)
const portActionMenuOptions = computed(() => [
  ...(forwardedUrl.value
    ? [
        { key: 'open-forward', label: '打开转发' },
        { key: 'copy-forward', label: '复制转发地址' },
      ]
    : [
        {
          key: 'create-forward',
          label: checkingForward.value ? '正在检查转发' : forwardCheckFailed.value ? '重新检查转发' : existingForward.value ? '启动 HTTP 转发' : '创建 HTTP 转发',
          disabled: !canCreateForward.value || creatingForward.value || checkingForward.value,
        },
      ]),
  { key: 'divider-port', type: 'divider' },
  {
    key: 'pin',
    label: selectedPortPinned.value ? '取消固定' : '固定到桌面',
    disabled: !selectedPortUrl.value,
  },
])

async function checkExistingForward() {
  const version = ++forwardCheckVersion
  forwardedUrl.value = null
  existingForward.value = null
  forwardCheckFailed.value = false
  const target = parseDockerHttpPort(selectedPort.value)
  if (!portActionVisible.value || !target) {
    checkingForward.value = false
    return
  }
  checkingForward.value = true
  try {
    const rules = await portForwardApi.list()
    if (version !== forwardCheckVersion) return
    const matches = rules.filter((rule) => rule.protocol === 'http' &&
      rule.remoteHost === target.remoteHost && rule.remotePort === target.remotePort)
    const rule = matches.find((rule) => rule.status === 'running') ?? matches[0]
    existingForward.value = rule ?? null
    if (rule?.status === 'running' && rule.accessPath) {
      forwardedUrl.value = resolvePortForwardHttpUrl(rule.accessPath, settingsStore.customEgressIp)
    }
  } catch (error) {
    if (version !== forwardCheckVersion) return
    forwardCheckFailed.value = true
    getUiApi().message.error(error instanceof Error ? error.message : '检查端口转发失败。')
  } finally {
    if (version === forwardCheckVersion) checkingForward.value = false
  }
}

watch([portActionVisible, selectedPort], () => { void checkExistingForward() })

function getContainerRowMoreActionOptions(container: DockerContainer) {
  const paused = isPaused(container)
  const isRunning = container.state === 'running'

  return [
    { key: 'stats', label: '监控', disabled: !isRunning },
    { key: 'logs', label: '日志' },
    { key: 'shell', label: '终端', disabled: !isRunning },
    { key: 'divider-1', type: 'divider' },
    { key: 'restart', label: '重启', disabled: !isRunning },
    { key: 'pause-toggle', label: paused ? '恢复' : '暂停', disabled: !isRunning },
    { key: 'inspect', label: '检查' },
    { key: 'edit', label: '编辑', disabled: isRunning },
    { key: 'rename', label: '重命名' },
    { key: 'recreate', label: '重建' },
    { key: 'divider-2', type: 'divider' },
    { key: 'remove', label: '删除' },
  ]
}

function getContainerPortOptions(container: DockerContainer) {
  return container.ports.map((port) => ({
    key: `port:${port}`,
    label: port,
    disabled: !parseContainerHostPort(port),
  }))
}

function handleContainerRowMoreAction(container: DockerContainer, key: string) {
  if (key.startsWith('port:')) {
    const port = key.slice('port:'.length)
    if (!parseContainerHostPort(port)) {
      return
    }
    selectedPortContainer.value = container
    selectedPort.value = port
    forwardedUrl.value = null
    portActionVisible.value = true
    return
  }

  switch (key) {
    case 'stats':
      props.controller.viewStats(container)
      break
    case 'logs':
      props.controller.viewLogs(container)
      break
    case 'shell':
      props.controller.enterShell(container)
      break
    case 'restart':
      props.controller.confirmContainerAction(container, 'restart')
      break
    case 'pause-toggle':
      props.controller.handleContainerAdvancedAction(
        container,
        isPaused(container) ? 'unpause' : 'pause',
      )
      break
    case 'inspect':
      props.controller.viewInspect(container)
      break
    case 'edit':
      props.controller.openEditContainer(container)
      break
    case 'rename':
      props.controller.openRenameDialog(container)
      break
    case 'recreate':
      props.controller.recreateContainer(container)
      break
    case 'remove':
      props.controller.confirmContainerAction(container, 'remove')
      break
  }
}

async function diagnoseContainer(container: DockerContainer) {
  const connectionId = props.controller.activeConnectionId
  diagnosingContainerId.value = container.id
  let recentLogs = ''
  if (connectionId) {
    try {
      const snapshot = await dockerApi.getContainerLogs(connectionId, container.id, {
        tail: 80,
        timestamps: true,
      })
      recentLogs = snapshot.events.map((event) => event.text).join('')
    } catch {
      // Proceed with container metadata even if logs cannot be fetched.
    }
  }
  diagnosingContainerId.value = null
  openAiDiagnose(desktopStore, {
    source: 'docker',
    title: `容器 ${container.name} 异常诊断`,
    prompt: buildDockerContainerDiagnosePrompt({ container, recentLogs }),
  })
}

function toggleContainerState(container: DockerContainer) {
  props.controller.confirmContainerAction(
    container,
    container.state === 'running' ? 'stop' : 'start',
  )
}

function openSelectedPort() {
  props.controller.openContainerPort(selectedPort.value)
  portActionVisible.value = false
}

async function createSelectedForward() {
  const container = selectedPortContainer.value
  if (!container || creatingForward.value) return
  const port = selectedPort.value
  creatingForward.value = true
  try {
    const url = await props.controller.createContainerHttpForward(container, port)
    if (selectedPortContainer.value === container && selectedPort.value === port) {
      forwardedUrl.value = url
    }
  } finally {
    creatingForward.value = false
  }
}

function openForwardedPort() {
  if (forwardedUrl.value) window.open(forwardedUrl.value, '_blank', 'noopener,noreferrer')
}

async function copyForwardedPort() {
  if (!forwardedUrl.value) return
  await navigator.clipboard.writeText(forwardedUrl.value)
  getUiApi().message.success('转发地址已复制。')
}

function toggleSelectedPortPin() {
  if (!selectedPortContainer.value) {
    return
  }

  props.controller.toggleContainerPortDesktopPin(selectedPortContainer.value, selectedPort.value)
  portActionVisible.value = false
}

function handlePortActionMenu(key: string) {
  switch (key) {
    case 'create-forward':
      if (forwardCheckFailed.value) void checkExistingForward()
      else void createSelectedForward()
      break
    case 'open-forward':
      openForwardedPort()
      break
    case 'copy-forward':
      void copyForwardedPort()
      break
    case 'pin':
      toggleSelectedPortPin()
      break
  }
}

function getContainerNetworksTitle(container: DockerContainer) {
  return container.networks.length
    ? container.networks
        .map((item) => `${item.name}${item.ipAddress ? ` (${item.ipAddress})` : ''}`)
        .join('\n')
    : '无网络信息'
}

function getContainerNetworkIpsTitle(container: DockerContainer) {
  const ipItems = container.networks
    .filter((item) => item.ipAddress)
    .map((item) => `${item.name}: ${item.ipAddress}`)

  return ipItems.length ? ipItems.join('\n') : '无 IP 地址'
}

function isPaused(container: DockerContainer) {
  return container.status.toLowerCase().includes('paused')
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <DockerTabToolbar>
      <template #left>
        <NButton type="primary" @click="controller.openCreateContainer">
          <template #icon>
            <NIcon>
              <Add />
            </NIcon>
          </template>
          新建容器
        </NButton>
      </template>

      <template #actions>
        <div class="container-toolbar-filters">
          <NInput
            :value="controller.containerSearchKeyword"
            clearable
            class="container-search-input"
            placeholder="搜索容器"
            @update:value="controller.setContainerSearchKeyword"
          >
            <template #prefix><Search :size="16" /></template>
          </NInput>
          <NSelect
            :value="controller.containerStatusFilter"
            class="container-filter-select"
            placeholder="请选择状态"
            :options="controller.containerStatusOptions"
            @update:value="controller.setContainerStatusFilter"
          />
          <NSelect
            :value="controller.containerComposeProjectFilter"
            class="container-compose-select"
            placeholder="请选择编排"
            :options="controller.containerComposeProjectOptions"
            @update:value="controller.setContainerComposeProjectFilter"
          />
          <NTooltip>
            <template #trigger>
              <NButton
                circle
                :loading="controller.loading"
                aria-label="刷新容器"
                @click="controller.refreshContainers"
              >
                <template #icon><RefreshCw :size="16" /></template>
              </NButton>
            </template>
            刷新
          </NTooltip>
        </div>
      </template>
    </DockerTabToolbar>

    <NEmpty v-if="controller.containers.length === 0" class="my-auto" />
    <div v-else class="container-list app-scrollbar app-scrollbar-compact">
      <div class="container-list__summary">共 {{ controller.containerTotal }} 个容器</div>

      <article
        v-for="container in controller.containers"
        :key="container.id"
        class="container-card"
      >
        <div class="container-card__icon" aria-hidden="true">
          <Box :size="28" :stroke-width="1.8" />
        </div>

        <div class="container-card__content">
          <div class="container-card__heading">
            <strong :title="container.name">{{ container.name }}</strong>
            <NTooltip trigger="hover" placement="top-start">
              <template #trigger>
                <NTag size="small" :type="getContainerStatusPresentation(container).type">
                  {{ getContainerStatusPresentation(container).label }}
                </NTag>
              </template>
              <div class="grid max-w-[360px] gap-[5px]">
                <strong>{{ getContainerStatusPresentation(container).description }}</strong>
                <span class="break-anywhere opacity-72"
                  >详细状态：{{ container.status || '-' }}</span
                >
              </div>
            </NTooltip>
            <NButton
              v-if="isAbnormalDockerContainer(container)"
              size="tiny"
              secondary
              type="warning"
              :loading="diagnosingContainerId === container.id"
              @click="diagnoseContainer(container)"
            >
              <template #icon><Sparkles :size="12" /></template>
              AI 诊断
            </NButton>
          </div>

          <div class="container-card__metadata">
            <span class="container-card__meta container-card__meta--wide" :title="container.image">
              <small>镜像</small>{{ container.image || '-' }}
            </span>
            <span class="container-card__meta" :title="container.composeProject || '独立容器'">
              <small>编排</small>{{ container.composeProject || '独立容器' }}
            </span>
            <span class="container-card__meta" :title="getContainerNetworksTitle(container)">
              <small>网络</small>{{ container.networks.map((item) => item.name).join(', ') || '-' }}
            </span>
            <span class="container-card__meta" :title="getContainerNetworkIpsTitle(container)">
              <small>IP</small
              >{{
                container.networks
                  .map((item) => item.ipAddress)
                  .filter(Boolean)
                  .join(', ') || '-'
              }}
            </span>
          </div>

          <div class="container-card__stats">
            <div class="container-card__metric">
              <span class="container-card__metric-label">CPU</span>
              <div class="container-card__meter" aria-hidden="true">
                <div
                  class="container-card__meter-fill"
                  :style="{ width: getUsageBarWidth(containerStats.get(container.id)?.cpuPercent) }"
                />
              </div>
              <span class="container-card__metric-value">
                {{ containerStats.get(container.id)?.cpuPercent ?? '—' }}
              </span>
            </div>
            <div class="container-card__metric container-card__metric--ram">
              <span class="container-card__metric-label">RAM</span>
              <div class="container-card__meter" aria-hidden="true">
                <div
                  class="container-card__meter-fill"
                  :style="{ width: getUsageBarWidth(containerStats.get(container.id)?.memPercent) }"
                />
              </div>
              <span class="container-card__metric-value">
                {{ containerStats.get(container.id)?.memUsage ?? '—' }}
              </span>
            </div>
            <div class="container-card__network">
              <span class="container-card__rate" title="上行速率">
                <ArrowUp :size="15" class="container-card__rate-up" aria-hidden="true" />
                <span class="sr-only">上行速率：</span>
                {{ formatNetworkRate(containerStats.get(container.id)?.networkTxBytesPerSecond) }}
              </span>
              <span class="container-card__rate" title="下行速率">
                <ArrowDown :size="15" class="container-card__rate-down" aria-hidden="true" />
                <span class="sr-only">下行速率：</span>
                {{ formatNetworkRate(containerStats.get(container.id)?.networkRxBytesPerSecond) }}
              </span>
            </div>
          </div>

          <div class="container-card__footer">
            <span class="container-card__id" :title="container.id">
              ID
              <CopyableText
                :text="container.id"
                :display-text="container.id.slice(0, 12)"
                success-message="已复制容器 ID。"
                error-message="复制容器 ID 失败。"
              />
            </span>
            <span>创建于 {{ controller.formatTime(container.createdAt) }}</span>
          </div>
        </div>

        <div class="container-card__actions">
          <NDropdown
            trigger="click"
            :options="getContainerPortOptions(container)"
            :disabled="container.ports.length === 0"
            @select="(key: string | number) => handleContainerRowMoreAction(container, String(key))"
          >
            <NTooltip>
              <template #trigger>
                <NButton
                  quaternary
                  circle
                  class="container-port-button"
                  :disabled="container.ports.length === 0"
                  aria-label="访问容器端口"
                >
                  <LogIn :size="16" />
                  <ChevronDown :size="12" />
                </NButton>
              </template>
              {{ container.ports.length ? '访问容器端口' : '没有可访问的端口' }}
            </NTooltip>
          </NDropdown>
          <NDropdown
            trigger="click"
            :options="getContainerRowMoreActionOptions(container)"
            @select="(key: string | number) => handleContainerRowMoreAction(container, String(key))"
          >
            <NButton quaternary circle aria-label="更多容器操作">
              <Ellipsis :size="19" />
            </NButton>
          </NDropdown>
          <NTooltip>
            <template #trigger>
              <NSwitch
                :value="container.state === 'running'"
                :aria-label="container.state === 'running' ? '停止容器' : '启动容器'"
                @update:value="toggleContainerState(container)"
              />
            </template>
            {{ container.state === 'running' ? '停止容器' : '启动容器' }}
          </NTooltip>
        </div>
      </article>
    </div>

    <div v-if="controller.containerTotal > 0" class="container-pagination">
      <NPagination
        :page="controller.containerPagination.page"
        :page-size="controller.containerPagination.pageSize"
        :item-count="controller.containerPagination.itemCount"
        :page-sizes="controller.containerPagination.pageSizes"
        show-size-picker
        @update:page="controller.handleContainerPageChange"
        @update:page-size="controller.handleContainerPageSizeChange"
      />
    </div>

    <NModal
      v-model:show="portActionVisible"
      preset="card"
      title="端口操作"
      style="width: min(460px, 92vw)"
    >
      <div class="port-action-content">
        <div>
          <span>容器</span>
          <strong>{{ selectedPortContainer?.name || '-' }}</strong>
        </div>
        <div>
          <span>端口映射</span>
          <strong>{{ selectedPort || '-' }}</strong>
        </div>
        <div>
          <span>访问地址</span>
          <strong :title="selectedPortUrl || '未映射宿主机端口'">
            {{ selectedPortUrl || '未映射宿主机端口' }}
          </strong>
        </div>
        <div v-if="forwardedUrl">
          <span>转发地址</span>
          <strong :title="forwardedUrl">{{ forwardedUrl }}</strong>
        </div>
      </div>
      <template #action>
        <div class="port-action-buttons">
          <NSpace :wrap="false" :size="8" justify="end">
            <NButton type="primary" :disabled="!selectedPortUrl" @click="openSelectedPort">
              打开
            </NButton>
            <NButton @click="portActionVisible = false">取消</NButton>
            <NDropdown
              trigger="click"
              :options="portActionMenuOptions"
              @select="(key: string | number) => handlePortActionMenu(String(key))"
            >
              <NButton :loading="creatingForward">
                <template #icon><Ellipsis :size="16" /></template>
                更多
              </NButton>
            </NDropdown>
          </NSpace>
        </div>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.container-search-input {
  width: min(280px, 30vw) !important;
  min-width: 180px;
  flex: none;
}

.container-toolbar-filters {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.container-filter-select {
  width: 124px;
}

.container-compose-select {
  width: 140px;
}

.container-list {
  display: flex;
  container-type: inline-size;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  padding: 1px 6px 8px 1px;
}

.container-list__summary {
  display: flex;
  flex: none;
  padding: 0 4px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
  font-size: 12px;
}

.container-card {
  display: grid;
  min-width: 0;
  grid-template-columns: 56px minmax(0, 1fr) auto;
  align-items: center;
  gap: 20px;
  border: 1px solid var(--docker-tab-card-border, rgba(148, 163, 184, 0.2));
  border-radius: 12px;
  background: var(--docker-card-background, transparent);
  padding: 20px;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.2s ease;
}

.container-card:hover {
  border-color: var(--app-primary-border);
  box-shadow: 0 8px 24px -20px rgba(var(--app-primary-rgb), 0.7);
  transform: translateY(-1px);
}

.container-card__icon {
  display: grid;
  width: 56px;
  height: 56px;
  place-items: center;
  align-self: start;
  border-radius: 12px;
  background: var(--app-primary-soft);
  color: var(--app-primary-color);
}

.container-card__content {
  min-width: 0;
}

.container-card__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}

.container-card__heading > strong {
  overflow: hidden;
  font-size: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.container-card__metadata {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1.8fr) repeat(3, minmax(0, 1fr));
  margin-top: 10px;
}

.container-card__meta {
  min-width: 0;
  overflow: hidden;
  border-left: 1px solid var(--docker-tab-card-border, rgba(148, 163, 184, 0.2));
  padding: 0 14px;
  color: var(--docker-text-secondary, rgba(71, 85, 105, 0.88));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.container-card__meta:first-child {
  border-left: 0;
  padding-left: 0;
}

.container-card__meta small {
  margin-right: 6px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
}

.container-card__stats {
  display: grid;
  max-width: 780px;
  grid-template-columns: repeat(2, minmax(0, 1fr)) auto;
  gap: 10px 24px;
  margin-top: 18px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.container-card__metric {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 2px 10px;
}

.container-card__metric-label {
  color: var(--docker-text-primary, currentColor);
  font-weight: 500;
}

.container-card__meter {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.28);
}

.container-card__meter-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--app-primary-color);
}

.container-card__metric--ram .container-card__meter-fill {
  background: #7957ff;
}

.container-card__metric-value {
  grid-column: 1 / -1;
  text-align: end;
  overflow-wrap: anywhere;
}

.container-card__network {
  display: flex;
  flex-wrap: wrap;
  align-self: start;
  gap: 4px 16px;
}

.container-card__rate {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 76px;
  white-space: nowrap;
}

.container-card__rate-up {
  color: #16a34a;
}

.container-card__rate-down {
  color: var(--app-primary-color);
}

.container-card__footer {
  display: flex;
  min-width: 0;
  margin-top: 12px;
  flex-wrap: wrap;
  gap: 6px 18px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
  font-size: 12px;
}

.container-card__footer > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.container-card__id {
  display: flex;
  align-items: center;
  gap: 5px;
}

.container-card__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

.container-port-button {
  display: flex;
  align-items: center;
  gap: 1px;
}

.container-pagination {
  display: flex;
  flex: none;
  justify-content: flex-end;
  border-top: 1px solid var(--docker-tab-card-border, rgba(148, 163, 184, 0.2));
  padding-top: 10px;
}

.port-action-content {
  display: grid;
  gap: 12px;
}

.port-action-content > div {
  display: grid;
  min-width: 0;
  grid-template-columns: 88px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}

.port-action-content span {
  opacity: 0.62;
}

.port-action-content strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.port-action-buttons {
  min-width: 0;
  overflow-x: auto;
  padding-bottom: 2px;
}

.port-action-buttons :deep(.n-space) {
  width: max-content;
  margin-left: auto;
}

@container (max-width: 740px) {
  .container-card {
    grid-template-columns: 56px minmax(0, 1fr);
  }

  .container-card__actions {
    grid-column: 2;
    justify-content: flex-end;
  }

  .container-card__metadata {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 0;
  }

  .container-card__meta:nth-child(3) {
    border-left: 0;
    padding-left: 0;
  }

  .container-card__stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .container-card__network {
    grid-column: 1 / -1;
  }
}

@media (max-width: 640px) {
  .container-toolbar-filters,
  .container-search-input {
    width: 100% !important;
  }

  .container-filter-select,
  .container-compose-select {
    min-width: 0;
    flex: 1;
  }
}

@container (max-width: 460px) {
  .container-card {
    grid-template-columns: 48px minmax(0, 1fr);
    gap: 10px;
    padding: 14px 12px;
  }

  .container-card__icon {
    width: 48px;
    height: 48px;
  }

  .container-card__metadata {
    grid-template-columns: 1fr;
  }

  .container-card__meta,
  .container-card__meta:nth-child(3) {
    border-left: 0;
    padding: 3px 0;
  }

  .container-card__actions {
    grid-column: 2;
    gap: 8px;
  }

  .container-card__stats {
    grid-template-columns: minmax(0, 1fr);
    margin-top: 12px;
  }

  .container-card__footer span:last-child {
    display: none;
  }
}
</style>
