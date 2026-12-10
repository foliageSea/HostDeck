<script setup lang="ts">
import type { SelectOption } from 'naive-ui'
import { computed, reactive, ref } from 'vue'
import { Add } from '@vicons/carbon'
import { Ellipsis, Network, RefreshCw, Search } from '@lucide/vue'
import {
  dockerApi,
  type DockerContainer,
  type DockerCreateNetworkPayload,
  type DockerNetwork,
} from '@/api/docker'
import CopyableText from '@/components/common/CopyableText.vue'
import { getUiApi } from '@/lib/ui'
import type { DockerViewController } from '../hooks/useDockerView'
import DockerCreateNetworkModal from './DockerCreateNetworkModal.vue'
import DockerTabToolbar from './DockerTabToolbar.vue'

const props = defineProps<{
  controller: DockerViewController
}>()

const createVisible = ref(false)
const createSubmitting = ref(false)
const connectVisible = ref(false)
const connectSubmitting = ref(false)
const containerOptions = ref<SelectOption[]>([])
const containerOptionsLoading = ref(false)
const selectedNetwork = ref<DockerNetwork | null>(null)
let containerOptionsRequestId = 0
const existingNetworkNames = computed(() =>
  props.controller.networks.map((item) => item.name).filter(Boolean),
)
const connectForm = reactive({
  container: '',
  disconnect: false,
  force: false,
})

function openCreateDialog() {
  if (!createSubmitting.value) createVisible.value = true
}

async function openConnectDialog(network: DockerNetwork, disconnect = false) {
  selectedNetwork.value = network
  connectForm.container = ''
  connectForm.disconnect = disconnect
  connectForm.force = false
  containerOptions.value = []
  connectVisible.value = true
  await loadContainerOptions(network, disconnect)
}

async function submitCreate(payload: DockerCreateNetworkPayload) {
  if (!createVisible.value || createSubmitting.value) return

  createSubmitting.value = true
  try {
    const success = await props.controller.createNetwork(payload)
    if (success) {
      createVisible.value = false
    }
  } finally {
    createSubmitting.value = false
  }
}

async function submitConnection() {
  if (!selectedNetwork.value || !connectForm.container.trim()) {
    return
  }

  connectSubmitting.value = true
  try {
    const success = await props.controller.updateNetworkConnection(
      selectedNetwork.value,
      connectForm.container.trim(),
      connectForm.disconnect,
      connectForm.force,
    )
    if (success) {
      connectVisible.value = false
    }
  } finally {
    connectSubmitting.value = false
  }
}

async function loadContainerOptions(network: DockerNetwork, disconnect: boolean) {
  const requestId = ++containerOptionsRequestId

  if (disconnect) {
    containerOptionsLoading.value = false
    containerOptions.value = (network.connectedContainerNames ?? []).map((name) => ({
      label: name,
      value: name,
    }))
    return
  }

  containerOptionsLoading.value = true
  try {
    const containers = await loadAllContainers()
    if (
      requestId !== containerOptionsRequestId ||
      selectedNetwork.value?.id !== network.id ||
      connectForm.disconnect !== disconnect
    ) {
      return
    }

    const connectedNames = new Set(network.connectedContainerNames ?? [])
    containerOptions.value = containers
      .filter((container) => container.name && !connectedNames.has(container.name))
      .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
      .map((container) => ({
        label: `${container.name} (${container.state || 'unknown'})`,
        value: container.name,
      }))
  } catch (error) {
    console.error('Failed to load container options', error)
    getUiApi().message.error(error instanceof Error ? error.message : '加载容器列表失败。')
  } finally {
    if (requestId === containerOptionsRequestId) {
      containerOptionsLoading.value = false
    }
  }
}

async function loadAllContainers() {
  const connectionId = props.controller.requireConnectionId()
  const pageSize = 100
  let page = 1
  let totalPages = 1
  const containerMap = new Map<string, DockerContainer>()

  while (page <= totalPages) {
    const result = await dockerApi.listContainers(connectionId, {
      page,
      pageSize,
      status: 'all',
    })
    totalPages = result.totalPages
    result.items.forEach((container) => {
      containerMap.set(container.id, container)
    })
    page += 1
  }

  return Array.from(containerMap.values())
}

function getContainerSelectPlaceholder() {
  if (connectForm.disconnect) {
    return containerOptions.value.length ? '请选择要断开的容器' : '当前网络暂无已连接容器'
  }

  if (containerOptionsLoading.value) {
    return '正在加载容器列表'
  }

  return containerOptions.value.length ? '请选择要连接的容器' : '当前没有可连接的容器'
}

function getConnectedContainersTitle(network: DockerNetwork) {
  const names = network.connectedContainerNames ?? []
  return names.length ? names.join('\n') : '暂无已连接容器'
}

function getConnectedContainersText(network: DockerNetwork) {
  const names = network.connectedContainerNames ?? []
  if (names.length === 0) {
    return '-'
  }

  return names.length <= 3
    ? names.join('、')
    : `${names.slice(0, 3).join('、')} 等 ${names.length} 个`
}

function isBuiltInNetwork(network: DockerNetwork) {
  return ['bridge', 'host', 'none'].includes(network.name)
}

function getNetworkMoreActionOptions(network: DockerNetwork) {
  return [
    { key: 'disconnect', label: '断开容器' },
    {
      key: 'remove',
      label: '删除',
      disabled: isBuiltInNetwork(network) || network.connectedContainers > 0,
    },
  ]
}

function handleNetworkMoreAction(network: DockerNetwork, action: string) {
  switch (action) {
    case 'disconnect':
      openConnectDialog(network, true)
      break
    case 'remove':
      props.controller.confirmRemoveNetwork(network)
      break
  }
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <DockerTabToolbar>
      <template #left>
        <NButton type="primary" :disabled="createSubmitting" @click="openCreateDialog">
          <template #icon>
            <NIcon>
              <Add />
            </NIcon>
          </template>
          新建网络
        </NButton>
      </template>

      <template #actions>
        <NInput
          v-model:value="controller.networkSearchKeyword"
          clearable
          class="network-search-input"
          placeholder="搜索网络"
        >
          <template #prefix><Search :size="16" /></template>
        </NInput>
        <NTooltip>
          <template #trigger>
            <NButton
              circle
              :loading="controller.loading"
              aria-label="刷新网络"
              @click="controller.refreshNetworks"
            >
              <template #icon><RefreshCw :size="16" /></template>
            </NButton>
          </template>
          刷新
        </NTooltip>
        <NButton @click="controller.confirmPruneNetworks">清理未使用</NButton>
      </template>
    </DockerTabToolbar>

    <NEmpty v-if="controller.filteredNetworks.length === 0" class="my-auto" />
    <div v-else class="network-list app-scrollbar app-scrollbar-compact">
      <div class="network-list__summary">共 {{ controller.filteredNetworks.length }} 个网络</div>

      <article
        v-for="network in controller.filteredNetworks"
        :key="network.id"
        class="network-card"
      >
        <div class="network-card__icon" aria-hidden="true">
          <Network :size="28" :stroke-width="1.8" />
        </div>

        <div class="network-card__content">
          <div class="network-card__heading">
            <strong :title="network.name">{{ network.name }}</strong>
            <NTag size="small">{{ network.driver }}</NTag>
            <NTag v-if="isBuiltInNetwork(network)" size="small" type="info">系统网络</NTag>
            <NTag v-if="network.internal" size="small" type="warning">Internal</NTag>
            <NTag v-if="network.attachable" size="small" type="success">Attachable</NTag>
            <NTag v-if="network.ingress" size="small" type="info">Ingress</NTag>
          </div>

          <div class="network-card__metadata">
            <span class="network-card__meta">
              <small>作用域</small>{{ network.scope || '-' }}
            </span>
            <span class="network-card__meta" :title="network.gateway || '-'">
              <small>网关</small>{{ network.gateway || '-' }}
            </span>
            <span class="network-card__meta">
              <small>容器</small>{{ network.connectedContainers }}
            </span>
            <span
              class="network-card__meta network-card__meta--wide"
              :title="getConnectedContainersTitle(network)"
            >
              <small>已连接</small>{{ getConnectedContainersText(network) }}
            </span>
          </div>

          <div class="network-card__footer">
            <span class="network-card__id" :title="network.id">
              ID
              <CopyableText
                :text="network.id"
                :display-text="network.id.slice(0, 12)"
                success-message="已复制网络 ID。"
                error-message="复制网络 ID 失败。"
              />
            </span>
            <span>创建于 {{ controller.formatTime(network.createdAt) }}</span>
          </div>
        </div>

        <div class="network-card__actions">
          <NButton text type="primary" @click="controller.viewNetworkInspect(network)"
            >检查</NButton
          >
          <NButton text type="primary" @click="openConnectDialog(network, false)">
            连接容器
          </NButton>
          <NDropdown
            trigger="click"
            :options="getNetworkMoreActionOptions(network)"
            @select="(action: string | number) => handleNetworkMoreAction(network, String(action))"
          >
            <NButton quaternary circle aria-label="更多网络操作">
              <Ellipsis :size="19" />
            </NButton>
          </NDropdown>
        </div>
      </article>
    </div>

    <DockerCreateNetworkModal
      v-model:show="createVisible"
      :submitting="createSubmitting"
      :existing-names="existingNetworkNames"
      @submit="submitCreate"
    />

    <NModal
      v-model:show="connectVisible"
      preset="card"
      :title="`${connectForm.disconnect ? '断开容器' : '连接容器'} · ${selectedNetwork?.name ?? ''}`"
      style="width: min(560px, 92vw)"
    >
      <NForm label-placement="top">
        <NFormItem label="容器">
          <NSelect
            :value="connectForm.container || null"
            :options="containerOptions"
            :loading="containerOptionsLoading"
            :placeholder="getContainerSelectPlaceholder()"
            :disabled="containerOptionsLoading || containerOptions.length === 0"
            clearable
            filterable
            @update:value="(value: string | null) => { connectForm.container = value ?? '' }"
          />
        </NFormItem>
        <NFormItem v-if="connectForm.disconnect" label="强制断开">
          <NSwitch v-model:value="connectForm.force" />
        </NFormItem>
      </NForm>
      <template #action>
        <NSpace justify="end">
          <NButton @click="connectVisible = false">取消</NButton>
          <NButton
            type="primary"
            :loading="connectSubmitting"
            :disabled="containerOptionsLoading || !connectForm.container"
            @click="submitConnection"
          >
            {{ connectForm.disconnect ? '断开' : '连接' }}
          </NButton>
        </NSpace>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.network-search-input {
  width: min(320px, 36vw) !important;
  min-width: 200px;
}

.network-list {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  padding: 1px 6px 8px 1px;
}

.network-list__summary {
  display: flex;
  flex: none;
  padding: 0 4px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
  font-size: 12px;
}

.network-card {
  display: grid;
  min-width: 0;
  grid-template-columns: 64px minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  border: 1px solid var(--docker-tab-card-border, rgba(148, 163, 184, 0.2));
  border-radius: 12px;
  background: var(--docker-card-background, transparent);
  padding: 20px;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.2s ease;
}

.network-card:hover {
  border-color: var(--app-primary-border);
  box-shadow: 0 8px 24px -20px rgba(var(--app-primary-rgb), 0.7);
  transform: translateY(-1px);
}

.network-card__icon {
  display: grid;
  width: 64px;
  height: 64px;
  place-items: center;
  border-radius: 12px;
  background: var(--app-primary-soft);
  color: var(--app-primary-color);
}

.network-card__content {
  min-width: 0;
}

.network-card__heading {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.network-card__heading > strong {
  overflow: hidden;
  max-width: 100%;
  font-size: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.network-card__metadata {
  display: grid;
  min-width: 0;
  grid-template-columns:
    minmax(90px, 0.6fr) minmax(140px, 1fr) minmax(80px, 0.45fr)
    minmax(180px, 1.6fr);
  margin-top: 10px;
}

.network-card__meta {
  min-width: 0;
  overflow: hidden;
  border-left: 1px solid var(--docker-tab-card-border, rgba(148, 163, 184, 0.2));
  padding: 0 14px;
  color: var(--docker-text-secondary, rgba(71, 85, 105, 0.88));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.network-card__meta:first-child {
  border-left: 0;
  padding-left: 0;
}

.network-card__meta small {
  margin-right: 6px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
}

.network-card__footer {
  display: flex;
  min-width: 0;
  margin-top: 12px;
  flex-wrap: wrap;
  gap: 6px 18px;
  color: var(--docker-text-muted, rgba(100, 116, 139, 0.78));
  font-size: 12px;
}

.network-card__footer > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.network-card__id {
  display: flex;
  align-items: center;
  gap: 5px;
}

.network-card__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 16px;
}

@media (max-width: 1100px) {
  .network-card {
    grid-template-columns: 56px minmax(0, 1fr);
  }

  .network-card__icon {
    width: 56px;
    height: 56px;
  }

  .network-card__actions {
    grid-column: 2;
    justify-content: flex-end;
  }

  .network-card__metadata {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 0;
  }

  .network-card__meta:nth-child(3) {
    border-left: 0;
    padding-left: 0;
  }
}

@media (max-width: 640px) {
  .network-search-input {
    width: calc(100% - 90px) !important;
    min-width: 0;
  }

  .network-card {
    grid-template-columns: 48px minmax(0, 1fr);
    gap: 10px;
    padding: 14px 12px;
  }

  .network-card__icon {
    width: 48px;
    height: 48px;
  }

  .network-card__metadata {
    grid-template-columns: 1fr;
  }

  .network-card__meta,
  .network-card__meta:nth-child(3) {
    border-left: 0;
    padding: 3px 0;
  }

  .network-card__actions {
    grid-column: 2;
    gap: 14px;
  }

  .network-card__footer span:last-child {
    display: none;
  }
}
</style>
