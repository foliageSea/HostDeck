<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import {
  Copy,
  ExternalLink,
  Laptop,
  List,
  Network,
  Pencil,
  Plus,
  Workflow,
  RefreshCw,
  Server,
  Trash2,
} from '@lucide/vue'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { Handle, Position, VueFlow } from '@vue-flow/core'
import type { Edge, Node } from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import type { FormInst, FormItemRule, FormRules } from 'naive-ui'
import {
  portForwardApi,
  type PortForwardPayload,
  type PortForwardProtocol,
  type PortForwardRule,
  type PortForwardStatus,
} from '@/api/port-forward'
import {
  resolvePortForwardHttpUrl,
  resolvePortForwardTcpAddress,
} from '@/lib/egress-host'
import { getUiApi } from '@/lib/ui'
import { useInitialFlowFit } from '@/hooks/useInitialFlowFit'
import { useSettingsStore } from '@/stores/settings'
import { useSshStore } from '@/stores/ssh'

const props = defineProps<{
  draftForward?: {
    protocol?: PortForwardProtocol
    name?: string
    remoteHost?: string
    remotePort?: number
    localPort?: number
  }
  focusToken?: number
}>()

const settingsStore = useSettingsStore()
const sshStore = useSshStore()
const formRef = ref<FormInst | null>(null)
const rules = ref<PortForwardRule[]>([])
const loading = ref(false)
const saving = ref(false)
const operatingId = ref<number | null>(null)
const dialogVisible = ref(false)
const editingId = ref<number | null>(null)
const viewMode = ref<'list' | 'flow'>('list')
const { flowReady } = useInitialFlowFit('port-forward-flow', 0.12, () => viewMode.value === 'flow')

function setViewMode(mode: typeof viewMode.value) {
  viewMode.value = mode
}

interface PortForwardNodeData {
  rule: PortForwardRule | null
}

const form = reactive({
  protocol: 'tcp' as PortForwardProtocol,
  bindHost: '127.0.0.1',
  enabled: true,
  localPort: 8081,
  name: '',
  remoteHost: '127.0.0.1',
  remotePort: 80,
})

function validateRequiredText(fieldName: string) {
  return (_rule: FormItemRule, value: string) => {
    if (typeof value !== 'string' || value.trim().length === 0) {
      return new Error(`请输入${fieldName}`)
    }

    return true
  }
}

function isValidIpv4(value: string) {
  const segments = value.split('.')
  if (segments.length !== 4) {
    return false
  }

  return segments.every((segment) => {
    if (!/^\d+$/.test(segment)) {
      return false
    }

    const numericValue = Number(segment)
    return numericValue >= 0 && numericValue <= 255
  })
}

function validateHost(fieldName: string) {
  return (_rule: FormItemRule, value: string) => {
    const trimmedValue = value.trim()
    if (!trimmedValue) {
      return new Error(`请输入${fieldName}`)
    }

    if (trimmedValue !== 'localhost' && !isValidIpv4(trimmedValue)) {
      return new Error(`${fieldName}仅支持 IPv4 或 localhost`)
    }

    return true
  }
}

function validatePort(_rule: FormItemRule, value: number | null) {
  if (!Number.isInteger(value) || value === null || value < 1 || value > 65535) {
    return new Error('端口范围为 1-65535 的整数')
  }

  return true
}

function validateLocalEndpoint(_rule: FormItemRule, value: number | null) {
  if (form.protocol === 'http') return true
  const portResult = validatePort(_rule, value)
  if (portResult instanceof Error) {
    return portResult
  }

  const bindHost = form.bindHost.trim()
  if (!bindHost) {
    return true
  }

  const duplicateRule = rules.value.find((rule) => {
    if (editingId.value !== null && rule.id === editingId.value) {
      return false
    }

    return rule.protocol !== 'http' && rule.bindHost.trim() === bindHost && rule.localPort === value
  })

  if (duplicateRule) {
    return new Error('该本地监听地址和端口已存在')
  }

  return true
}

const formRules: FormRules = {
  bindHost: [{ required: true, validator: validateHost('本地绑定地址') }],
  localPort: [{ required: true, validator: validateLocalEndpoint }],
  name: [{ required: true, validator: validateRequiredText('名称') }],
  remoteHost: [{ required: true, validator: validateHost('远端主机') }],
  remotePort: [{ required: true, validator: validatePort }],
}

const hasConnection = computed(() => Boolean(sshStore.connectionId && sshStore.isConnected))
const connectionText = computed(() => {
  if (!hasConnection.value) {
    return '未连接 SSH'
  }

  return `${sshStore.username}@${sshStore.host}:${sshStore.port}`
})
const runningCount = computed(() => rules.value.filter((rule) => rule.status === 'running').length)
const totalCount = computed(() => rules.value.length)
const flowNodes = computed<Node<PortForwardNodeData>[]>(() => {
  if (rules.value.length === 0) {
    return []
  }

  const hostNode: Node<PortForwardNodeData> = {
    id: 'ssh-host',
    type: 'host',
    position: { x: 36, y: 54 + (rules.value.length - 1) * 95 },
    draggable: false,
    selectable: false,
    connectable: false,
    data: { rule: null },
  }
  const serviceNodes = rules.value.flatMap((rule, index) => {
    const rowTop = index * 190 + 36
    const nodeDefaults = {
      draggable: false,
      selectable: true,
      connectable: false,
      data: { rule },
    }

    return [
      {
        ...nodeDefaults,
        id: `remote:${rule.id}`,
        type: 'remote',
        position: { x: 350, y: rowTop },
      },
      {
        ...nodeDefaults,
        id: `local:${rule.id}`,
        type: 'local',
        position: { x: 734, y: rowTop + 18 },
      },
    ]
  })

  return [hostNode, ...serviceNodes]
})
const flowEdges = computed<Edge[]>(() =>
  rules.value.flatMap((rule) => {
    const color =
      rule.status === 'running' ? '#16a34a' : rule.status === 'error' ? '#ef4444' : '#94a3b8'
    const edgeDefaults = {
      animated: rule.enabled,
      type: 'smoothstep',
      style: { stroke: color, strokeWidth: rule.status === 'running' ? 2.4 : 1.7 },
    }

    return [
      {
        ...edgeDefaults,
        id: `host-remote:${rule.id}`,
        source: 'ssh-host',
        target: `remote:${rule.id}`,
      },
      {
        ...edgeDefaults,
        id: `remote-local:${rule.id}`,
        source: `remote:${rule.id}`,
        target: `local:${rule.id}`,
      },
    ]
  }),
)

function statusType(status: PortForwardStatus) {
  if (status === 'running') {
    return 'success'
  }

  if (status === 'error') {
    return 'error'
  }

  return 'default'
}

function statusText(status: PortForwardStatus) {
  if (status === 'running') {
    return '运行中'
  }

  if (status === 'error') {
    return '异常'
  }

  return '已停止'
}

function localAddress(rule: PortForwardRule) {
  if (rule.protocol === 'http' && rule.accessPath) {
    return resolvePortForwardHttpUrl(rule.accessPath, settingsStore.customEgressIp)
  }
  return resolvePortForwardTcpAddress(rule.bindHost, rule.localPort, settingsStore.customEgressIp)
}

function resetForm() {
  form.protocol = 'tcp'
  editingId.value = null
  form.bindHost = '127.0.0.1'
  form.enabled = true
  form.localPort = 8081
  form.name = ''
  form.remoteHost = '127.0.0.1'
  form.remotePort = 80
}

function payloadFromForm(): PortForwardPayload {
  return {
    protocol: form.protocol,
    bindHost: form.protocol === 'tcp' ? form.bindHost.trim() : undefined,
    enabled: form.enabled,
    localPort: form.protocol === 'tcp' ? Number(form.localPort) : undefined,
    name: form.name.trim(),
    remoteHost: form.remoteHost.trim(),
    remotePort: Number(form.remotePort),
    connectionId: sshStore.connectionId,
  }
}

function upsertRule(nextRule: PortForwardRule) {
  const index = rules.value.findIndex((rule) => rule.id === nextRule.id)
  if (index === -1) {
    rules.value.unshift(nextRule)
    return
  }

  rules.value[index] = nextRule
}

async function fetchRules() {
  loading.value = true
  try {
    rules.value = await portForwardApi.list()
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '加载端口转发配置失败。')
  } finally {
    loading.value = false
  }
}

function openCreateDialog() {
  resetForm()
  dialogVisible.value = true
  void nextTick(() => formRef.value?.restoreValidation())
}

function openEditDialog(rule: PortForwardRule) {
  form.protocol = rule.protocol ?? 'tcp'
  editingId.value = rule.id
  form.bindHost = rule.bindHost
  form.enabled = rule.enabled
  form.localPort = rule.localPort
  form.name = rule.name
  form.remoteHost = rule.remoteHost
  form.remotePort = rule.remotePort
  dialogVisible.value = true
  void nextTick(() => formRef.value?.restoreValidation())
}

async function submitForm() {
  try {
    await formRef.value?.validate()
  } catch {
    return
  }
  if (form.enabled && !hasConnection.value) {
    getUiApi().message.warning('启用端口转发前请先连接 SSH。')
    return
  }

  saving.value = true
  try {
    const payload = payloadFromForm()
    const nextRule =
      editingId.value === null
        ? await portForwardApi.create(payload)
        : await portForwardApi.update(editingId.value, payload)
    upsertRule(nextRule)
    dialogVisible.value = false
    getUiApi().message.success('端口转发配置已保存。')
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '保存端口转发配置失败。')
  } finally {
    saving.value = false
  }
}

async function toggleRule(rule: PortForwardRule, value: boolean) {
  if (value && !hasConnection.value) {
    getUiApi().message.warning('启用端口转发前请先连接 SSH。')
    return
  }

  operatingId.value = rule.id
  try {
    const nextRule = value
      ? await portForwardApi.start(rule.id, sshStore.connectionId as string)
      : await portForwardApi.stop(rule.id)
    upsertRule(nextRule)
    getUiApi().message.success(value ? '端口转发已启动。' : '端口转发已停止。')
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '更新端口转发状态失败。')
  } finally {
    operatingId.value = null
  }
}

function removeRule(rule: PortForwardRule) {
  getUiApi().dialog.warning({
    content: `删除后会停止“${rule.name}”并移除配置。`,
    negativeText: '取消',
    positiveText: '删除',
    title: '删除端口转发',
    onPositiveClick: async () => {
      operatingId.value = rule.id
      try {
        await portForwardApi.delete(rule.id)
        rules.value = rules.value.filter((item) => item.id !== rule.id)
        getUiApi().message.success('端口转发配置已删除。')
      } catch (error) {
        getUiApi().message.error(error instanceof Error ? error.message : '删除端口转发配置失败。')
      } finally {
        operatingId.value = null
      }
    },
  })
}

function canOpenHttpForward(rule: PortForwardRule) {
  return rule.protocol === 'http' && rule.status === 'running' && Boolean(rule.accessPath)
}

async function copyLocalUrl(rule: PortForwardRule) {
  await navigator.clipboard.writeText(localAddress(rule))
  getUiApi().message.success('访问地址已复制。')
}

function openCreateDialogWithDraft(draft: NonNullable<typeof props.draftForward>) {
  resetForm()
  if (draft.protocol) form.protocol = draft.protocol
  if (draft.name) form.name = draft.name
  if (draft.remoteHost) form.remoteHost = draft.remoteHost
  if (typeof draft.remotePort === 'number' && Number.isInteger(draft.remotePort)) {
    form.remotePort = draft.remotePort
  }
  if (typeof draft.localPort === 'number' && Number.isInteger(draft.localPort)) {
    form.localPort = draft.localPort
  }
  dialogVisible.value = true
  void nextTick(() => formRef.value?.restoreValidation())
}

watch(
  () => [props.draftForward, props.focusToken] as const,
  ([draft]) => {
    if (draft) {
      openCreateDialogWithDraft(draft)
    }
  },
)

onMounted(() => {
  void fetchRules()
  if (props.draftForward) {
    openCreateDialogWithDraft(props.draftForward)
  }
})
</script>

<template>
  <div
    class="port-forward-view flex h-full min-h-0 flex-col"
    :class="{ 'is-dark': settingsStore.isDark }"
  >
    <header class="flow-header">
      <div class="min-w-0">
        <div class="flex items-center gap-[10px]">
          <div class="flow-title-icon"><Network :size="18" /></div>
          <div>
            <h1 class="m-0 text-[20px] font-700 leading-tight">端口转发</h1>
          </div>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-[8px]">
        <div class="flow-metric">
          <strong>{{ runningCount }}</strong
          ><span>运行</span>
        </div>
        <div class="flow-metric">
          <strong>{{ totalCount }}</strong
          ><span>规则</span>
        </div>
        <NButtonGroup role="group" aria-label="端口转发视图">
          <NButton
            :type="viewMode === 'list' ? 'primary' : 'default'"
            secondary
            :aria-pressed="viewMode === 'list'"
            @click="setViewMode('list')"
          >
            <template #icon><List :size="16" /></template>
            列表
          </NButton>
          <NButton
            :type="viewMode === 'flow' ? 'primary' : 'default'"
            secondary
            :aria-pressed="viewMode === 'flow'"
            @click="setViewMode('flow')"
          >
            <template #icon><Workflow :size="16" /></template>
            流程图
          </NButton>
        </NButtonGroup>
        <NTooltip>
          <template #trigger>
            <NButton circle secondary :loading="loading" aria-label="刷新" @click="fetchRules">
              <template #icon><RefreshCw :size="16" /></template>
            </NButton>
          </template>
          刷新规则
        </NTooltip>
        <NButton type="primary" @click="openCreateDialog">
          <template #icon><Plus :size="16" /></template>
          新增转发
        </NButton>
      </div>
    </header>

    <main v-if="viewMode === 'list'" class="rule-list-panel" :aria-busy="loading">
      <ul v-if="rules.length" class="rule-list" aria-label="端口转发规则">
        <li v-for="rule in rules" :key="rule.id" class="rule-row app-radius-item">
          <div class="rule-summary">
            <strong class="rule-name">{{ rule.name }}</strong>
            <NTag size="small">{{ rule.protocol?.toUpperCase() || 'TCP' }}</NTag>
            <NTag :type="statusType(rule.status)" size="small">{{ statusText(rule.status) }}</NTag>
          </div>
          <dl class="rule-details">
            <div>
              <dt>{{ rule.protocol === 'http' ? 'HTTP 访问地址' : '本地访问地址' }}</dt>
              <dd class="rule-address" :title="localAddress(rule)">
                <a
                  v-if="canOpenHttpForward(rule)"
                  class="rule-address-link"
                  :href="localAddress(rule)"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span class="rule-address-link__text">{{ localAddress(rule) }}</span>
                  <ExternalLink :size="13" class="rule-address-link__icon" aria-hidden="true" />
                </a>
                <template v-else>{{ localAddress(rule) }}</template>
              </dd>
            </div>
            <div>
              <dt>远程服务</dt>
              <dd class="rule-address" :title="`${rule.remoteHost}:${rule.remotePort}`">
                {{ rule.remoteHost }}:{{ rule.remotePort }}
              </dd>
            </div>
            <div>
              <dt>活跃连接</dt>
              <dd>{{ rule.activeConnections ?? 0 }}</dd>
            </div>
          </dl>
          <p v-if="rule.error" class="rule-error">{{ rule.error }}</p>
          <div class="rule-actions">
            <NSwitch
              :value="rule.enabled"
              :loading="operatingId === rule.id"
              :aria-label="'启用 ' + rule.name"
              size="small"
              @update:value="toggleRule(rule, $event)"
            />
            <span>{{ rule.enabled ? '已启用' : '已停用' }}</span>
            <NButton size="small" tertiary @click="copyLocalUrl(rule)">
              <template #icon><Copy :size="14" /></template>
              复制地址
            </NButton>
            <NButton size="small" tertiary @click="openEditDialog(rule)">
              <template #icon><Pencil :size="14" /></template>
              编辑
            </NButton>
            <NButton size="small" tertiary type="error" @click="removeRule(rule)">
              <template #icon><Trash2 :size="14" /></template>
              删除
            </NButton>
          </div>
        </li>
      </ul>
      <div v-if="loading && !rules.length" class="rule-list-placeholder"><NSpin size="large" /></div>
      <div v-else-if="!rules.length" class="rule-list-placeholder">
        <NEmpty description="暂无端口转发规则">
          <template #extra>
            <NButton type="primary" @click="openCreateDialog">
              <template #icon><Plus :size="16" /></template>
              创建第一条规则
            </NButton>
          </template>
        </NEmpty>
      </div>
    </main>
    <main v-else class="flow-canvas">
      <VueFlow
        id="port-forward-flow"
        :nodes="flowNodes"
        :edges="flowEdges"
        :nodes-draggable="false"
        :min-zoom="0.35"
        :max-zoom="1.5"
        :zoom-on-double-click="false"
        :delete-key-code="null"
        :style="flowReady ? undefined : { opacity: 0 }"
        :inert="!flowReady"
      >
        <Background :gap="22" :size="1.2" :color="settingsStore.isDark ? '#334155' : '#cbd5e1'" />
        <Controls position="bottom-left" />

        <template #node-host>
          <article class="endpoint-node host-node">
            <div class="node-icon"><Server :size="20" /></div>
            <div class="min-w-0 flex-1">
              <div class="node-label">SSH 主机</div>
              <div class="node-address" :title="connectionText">{{ connectionText }}</div>
              <div class="node-caption">{{ totalCount }} 个远程服务</div>
            </div>
            <Handle type="source" :position="Position.Right" />
          </article>
        </template>

        <template #node-remote="{ data }">
          <article
            v-if="data.rule"
            class="service-node"
            :class="`status-${data.rule.status}`"
            :aria-label="`${data.rule.name}，${statusText(data.rule.status)}`"
          >
            <Handle type="target" :position="Position.Left" />
            <div class="service-heading">
              <div class="min-w-0">
                <div class="node-label">远程服务</div>
                <div class="truncate text-[15px] font-700" :title="data.rule.name">
                  {{ data.rule.name }}
                </div>
              </div>
              <NTag :type="statusType(data.rule.status)" size="small">
                {{ data.rule.protocol?.toUpperCase() || 'TCP' }} · {{ statusText(data.rule.status) }}
              </NTag>
            </div>
            <div v-if="data.rule.error" class="node-error" :title="data.rule.error">
              {{ data.rule.error }}
            </div>
            <div v-else class="service-meta">
              <span>{{ data.rule.remoteHost }}:{{ data.rule.remotePort }}</span>
              <span>活跃连接 {{ data.rule.activeConnections ?? 0 }}</span>
            </div>
            <div
              class="service-actions nodrag nopan nowheel"
              @pointerdown.stop
              @mousedown.stop
              @click.stop
            >
              <div class="flex items-center gap-[7px]" @click.stop>
                <NSwitch
                  :value="data.rule.enabled"
                  :loading="operatingId === data.rule.id"
                  size="small"
                  @click.stop
                  @update:value="toggleRule(data.rule, $event)"
                />
                <span>{{ data.rule.enabled ? '已启用' : '已停用' }}</span>
              </div>
              <div class="flex items-center gap-[2px]">
                <NTooltip>
                  <template #trigger>
                    <button
                      class="icon-action"
                      type="button"
                      aria-label="编辑"
                      @mousedown.stop
                      @click="openEditDialog(data.rule)"
                    >
                      <Pencil :size="14" />
                    </button>
                  </template>
                  编辑规则
                </NTooltip>
                <NTooltip>
                  <template #trigger>
                    <button
                      class="icon-action danger"
                      type="button"
                      aria-label="删除"
                      @mousedown.stop
                      @click="removeRule(data.rule)"
                    >
                      <Trash2 :size="14" />
                    </button>
                  </template>
                  删除规则
                </NTooltip>
              </div>
            </div>
            <Handle type="source" :position="Position.Right" />
          </article>
        </template>

        <template #node-local="{ data }">
          <article v-if="data.rule" class="endpoint-node local-node">
            <Handle type="target" :position="Position.Left" />
            <div class="node-icon"><Laptop :size="20" /></div>
            <div class="min-w-0 flex-1">
              <div class="node-label">{{ data.rule.protocol === 'http' ? 'HTTP 访问' : '本地服务' }}</div>
              <a
                v-if="canOpenHttpForward(data.rule)"
                class="node-address node-address-link nodrag nopan"
                :href="localAddress(data.rule)"
                target="_blank"
                rel="noopener noreferrer"
                :title="localAddress(data.rule)"
                @pointerdown.stop
                @click.stop
              >
                {{ localAddress(data.rule) }}
              </a>
              <div v-else class="node-address" :title="localAddress(data.rule)">
                {{ localAddress(data.rule) }}
              </div>
              <div class="node-links">
                <button
                  class="node-link nodrag nopan"
                  type="button"
                  @pointerdown.stop
                  @click.stop="copyLocalUrl(data.rule)"
                >
                  <Copy :size="12" />复制地址
                </button>
              </div>
            </div>
          </article>
        </template>
      </VueFlow>

      <div v-if="loading || (rules.length && !flowReady)" class="canvas-overlay">
        <NSpin size="large" />
      </div>
      <div v-else-if="rules.length === 0" class="canvas-overlay">
        <NEmpty description="暂无端口转发流程">
          <template #extra>
            <NButton type="primary" @click="openCreateDialog">
              <template #icon><Plus :size="16" /></template>
              创建第一条流程
            </NButton>
          </template>
        </NEmpty>
      </div>

      <div class="flow-legend">
        <span><i class="running"></i>运行中</span>
        <span><i class="stopped"></i>已停止</span>
        <span><i class="error"></i>异常</span>
      </div>
    </main>

    <NModal
      v-model:show="dialogVisible"
      preset="card"
      :title="editingId === null ? '新增端口转发' : '编辑端口转发'"
      class="max-w-[560px]"
    >
      <NForm ref="formRef" :model="form" :rules="formRules" label-placement="top">
        <NFormItem label="名称" path="name">
          <NInput v-model:value="form.name" placeholder="例如：远端 Web 服务" />
        </NFormItem>
        <NFormItem label="协议" path="protocol">
          <NSelect
            v-model:value="form.protocol"
            :options="[{ label: 'TCP', value: 'tcp' }, { label: 'HTTP', value: 'http' }]"
          />
        </NFormItem>
        <div v-if="form.protocol === 'tcp'" class="grid grid-cols-2 gap-[12px] lt-md:grid-cols-1">
          <NFormItem label="本地绑定地址" path="bindHost">
            <NInput v-model:value="form.bindHost" placeholder="127.0.0.1" />
          </NFormItem>
          <NFormItem label="本地端口" path="localPort">
            <NInputNumber v-model:value="form.localPort" class="w-full" :min="1" :max="65535" />
          </NFormItem>
        </div>
        <div class="grid grid-cols-2 gap-[12px] lt-md:grid-cols-1">
          <NFormItem label="远端主机" path="remoteHost">
            <NInput v-model:value="form.remoteHost" placeholder="127.0.0.1" />
          </NFormItem>
          <NFormItem label="远端端口" path="remotePort">
            <NInputNumber v-model:value="form.remotePort" class="w-full" :min="1" :max="65535" />
          </NFormItem>
        </div>
        <NFormItem label="保存并启动">
          <NSwitch v-model:value="form.enabled" />
        </NFormItem>
      </NForm>
      <template #footer>
        <div class="flex justify-end gap-[10px]">
          <NButton @click="dialogVisible = false">取消</NButton>
          <NButton type="primary" :loading="saving" @click="submitForm">保存</NButton>
        </div>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.port-forward-view {
  color: #172033;
  background: transparent;
}

.port-forward-view.is-dark {
  color: #e5e7eb;
  background: transparent;
}

.flow-header {
  z-index: 2;
  display: flex;
  min-height: 78px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 13px 20px;
  border-bottom: 1px solid #dbe2ea;
  background: transparent;
}

.is-dark .flow-header {
  border-bottom-color: #273244;
  background: transparent;
}

.flow-title-icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 10px;
  color: #0369a1;
  background: #e0f2fe;
}

.is-dark .flow-title-icon {
  color: #7dd3fc;
  background: rgba(14, 165, 233, 0.15);
}

.flow-legend i {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: #f59e0b;
}

.flow-metric {
  display: flex;
  height: 30px;
  align-items: baseline;
  gap: 5px;
  padding: 0 4px;
  color: #64748b;
  font-size: 11px;
}

.flow-metric strong {
  color: #0f172a;
  font-size: 17px;
}

.is-dark .flow-metric strong {
  color: #f8fafc;
}

.rule-list-panel {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow: auto;
}

.rule-list {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 16px clamp(12px, 3vw, 24px);
  list-style: none;
}

.rule-row {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: rgba(248, 249, 251, 0.78);
}

.is-dark .rule-row {
  background: rgba(23, 32, 51, 0.72);
}

.rule-summary,
.rule-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rule-name,
.rule-error {
  overflow-wrap: anywhere;
}

.rule-details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 168px), 1fr));
  gap: 10px 20px;
  margin: 12px 0;
}

.rule-details > div {
  min-width: 0;
}

.rule-details dt,
.rule-actions > span {
  font-size: 12px;
  opacity: 0.75;
}

.rule-details dd {
  margin: 3px 0 0;
}

.rule-address {
  min-width: 0;
  overflow: hidden;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rule-address-link {
  display: inline-flex;
  max-width: 100%;
  min-width: 0;
  align-items: center;
  gap: 5px;
  color: #0284c7;
  text-decoration: none;
  transition: color 150ms ease;
}

.rule-address-link__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rule-address-link:hover {
  color: #0369a1;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.is-dark .rule-address-link {
  color: #38bdf8;
}

.is-dark .rule-address-link:hover {
  color: #7dd3fc;
}

.rule-address-link__icon {
  flex: 0 0 auto;
  opacity: 0.8;
}

.rule-error {
  margin: 0 0 12px;
  color: #b91c1c;
}

.is-dark .rule-error {
  color: #fca5a5;
}

.rule-actions {
  justify-content: flex-end;
  padding-top: 10px;
  border-top: 1px solid rgba(148, 163, 184, 0.25);
}

.rule-list-placeholder {
  display: grid;
  flex: 1;
  place-items: center;
  padding: 16px;
}

.flow-canvas {
  position: relative;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  background: transparent;
}

.is-dark .flow-canvas {
  background: transparent;
}

.endpoint-node,
.service-node {
  box-sizing: border-box;
  border: 1px solid #d7dee8;
  background: rgba(247, 248, 250, 0.96);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
}

:deep(.vue-flow__node.selected .endpoint-node),
:deep(.vue-flow__node.selected .service-node) {
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
}

.is-dark :deep(.vue-flow__node.selected .endpoint-node),
.is-dark :deep(.vue-flow__node.selected .service-node) {
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.25);
}

.endpoint-node {
  display: flex;
  width: 248px;
  min-height: 104px;
  align-items: center;
  gap: 12px;
  padding: 15px;
  border-radius: 14px;
}

.service-node {
  width: 300px;
  min-height: 140px;
  overflow: hidden;
  padding: 17px 16px 0;
  border-radius: 16px;
}

.service-node.status-running {
  box-shadow: 0 10px 30px rgba(34, 197, 94, 0.11);
}

.is-dark .endpoint-node,
.is-dark .service-node {
  border-color: #334155;
  background: rgba(23, 32, 51, 0.97);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.25);
}

.node-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 11px;
  color: #0369a1;
  background: #e0f2fe;
}

.host-node .node-icon {
  color: #7c3aed;
  background: #ede9fe;
}

.is-dark .node-icon {
  color: #7dd3fc;
  background: rgba(14, 165, 233, 0.14);
}

.is-dark .host-node .node-icon {
  color: #c4b5fd;
  background: rgba(139, 92, 246, 0.15);
}

.node-label {
  margin-bottom: 5px;
  color: #64748b;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.node-address {
  overflow: hidden;
  color: #0f172a;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-dark .node-address {
  color: #f1f5f9;
}

.node-address-link {
  display: block;
  color: #0284c7;
  text-decoration: none;
}

.node-address-link:hover {
  color: #0369a1;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.is-dark .node-address-link {
  color: #38bdf8;
}

.is-dark .node-address-link:hover {
  color: #7dd3fc;
}

.node-links {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 7px;
}

.node-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  color: #0284c7;
  background: transparent;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.node-link:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.node-caption {
  margin-top: 7px;
  color: #94a3b8;
  font-size: 10px;
}

.service-heading,
.service-actions,
.service-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.service-meta {
  margin-top: 9px;
  color: #64748b;
  font-size: 11px;
}

.node-error {
  overflow: hidden;
  margin-top: 8px;
  color: #ef4444;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.service-actions {
  min-height: 40px;
  margin: 10px -16px 0;
  padding: 0 10px 0 16px;
  border-top: 1px solid #e8edf3;
  color: #64748b;
  font-size: 11px;
}

.is-dark .service-actions {
  border-top-color: #334155;
}

.icon-action {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  color: #64748b;
  background: transparent;
  cursor: pointer;
}

.icon-action:hover {
  color: #0284c7;
  background: #e0f2fe;
}

.icon-action.danger:hover {
  color: #dc2626;
  background: #fee2e2;
}

.is-dark .icon-action:hover {
  color: #7dd3fc;
  background: rgba(14, 165, 233, 0.14);
}

.is-dark .icon-action.danger:hover {
  color: #fca5a5;
  background: rgba(239, 68, 68, 0.14);
}

.endpoint-node :deep(.vue-flow__handle),
.service-node :deep(.vue-flow__handle) {
  width: 9px;
  height: 9px;
  border: 2px solid #fff;
  background: #0ea5e9;
  box-shadow: 0 0 0 1px #0ea5e9;
}

.is-dark .endpoint-node :deep(.vue-flow__handle),
.is-dark .service-node :deep(.vue-flow__handle) {
  border-color: #172033;
}

.canvas-overlay {
  position: absolute;
  z-index: 4;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(245, 247, 250, 0.72);
  backdrop-filter: blur(2px);
}

.is-dark .canvas-overlay {
  background: rgba(17, 24, 39, 0.72);
}

.flow-legend {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  color: #64748b;
  background: rgba(248, 249, 251, 0.92);
  font-size: 10px;
  backdrop-filter: blur(8px);
}

.flow-legend span {
  display: flex;
  align-items: center;
  gap: 5px;
}

.flow-legend i.running {
  background: #22c55e;
}

.flow-legend i.stopped {
  background: #94a3b8;
}

.flow-legend i.error {
  background: #ef4444;
}

.is-dark .flow-legend {
  border-color: #334155;
  color: #94a3b8;
  background: rgba(23, 32, 51, 0.88);
}

:deep(.vue-flow__edge.animated path) {
  animation-duration: 0.8s;
}

:deep(.vue-flow__controls) {
  overflow: hidden;
  border: 1px solid #dbe2ea;
  border-radius: 9px;
  box-shadow: 0 5px 18px rgba(15, 23, 42, 0.08);
}

.is-dark :deep(.vue-flow__controls) {
  border-color: #334155;
}

.is-dark :deep(.vue-flow__controls-button) {
  border-bottom-color: #334155;
  color: #f1f5f9;
  background: #1e293b;
}

.is-dark :deep(.vue-flow__controls-button:hover) {
  color: #ffffff;
  background: #334155;
}

.is-dark :deep(.vue-flow__controls-button svg) {
  fill: currentColor;
  stroke: currentColor;
}

.is-dark :deep(.vue-flow__controls-button:disabled) {
  color: #64748b;
  background: #172033;
}

@media (max-width: 760px) {
  .flow-header {
    align-items: flex-start;
    padding: 12px 14px;
  }

  .flow-metric {
    display: none;
  }
}

@media (max-width: 480px) {
  .flow-header {
    flex-wrap: wrap;
    gap: 10px;
  }
}
</style>
