<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  AlertTriangle,
  Info,
  Lock,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from '@lucide/vue'
import {
  firewallApi,
  type FirewallAction,
  type FirewallProtocol,
  type FirewallRule,
  type FirewallSnapshot,
} from '@/api/firewall'
import { getUiApi } from '@/lib/ui'
import { useSettingsStore } from '@/stores/settings'
import { filterFirewallRules } from '../helpers'

export interface FirewallDraftRule {
  port?: string
  protocol?: FirewallProtocol
  action?: FirewallAction
  comment?: string
}

const props = defineProps<{
  connectionId: string | null
  snapshot: FirewallSnapshot | null
  loading: boolean
  initialKeyword?: string
  draftRule?: FirewallDraftRule | null
  draftToken?: number
}>()

const emit = defineEmits<{
  refresh: [zone?: string]
  updated: [snapshot: FirewallSnapshot]
}>()

const settingsStore = useSettingsStore()

const actionFilter = ref<'any' | 'allow' | 'deny'>('any')
const keyword = ref(props.initialKeyword ?? '')
const toggling = ref(false)
const savingRule = ref(false)
const deletingId = ref<string | null>(null)
const quickAllowingSsh = ref(false)

const addModalVisible = ref(false)
const enableModalVisible = ref(false)
const ensureSshOnEnable = ref(true)

const form = reactive({
  targetMode: 'port' as 'port' | 'service',
  port: '',
  service: '',
  protocol: 'tcp' as FirewallProtocol,
  action: 'allow' as FirewallAction,
  source: '',
  comment: '',
})

const quickPresets = [
  { label: 'HTTP 80', port: '80', protocol: 'tcp' as const, comment: 'HTTP' },
  { label: 'HTTPS 443', port: '443', protocol: 'tcp' as const, comment: 'HTTPS' },
  { label: 'SSH 22', port: '22', protocol: 'tcp' as const, comment: 'SSH' },
  { label: 'MySQL 3306', port: '3306', protocol: 'tcp' as const, comment: 'MySQL' },
  { label: 'Redis 6379', port: '6379', protocol: 'tcp' as const, comment: 'Redis' },
]

const rules = computed(() => props.snapshot?.rules ?? [])
const filteredRules = computed(() =>
  filterFirewallRules(rules.value, { keyword: keyword.value, action: actionFilter.value }),
)
const allowCount = computed(
  () => rules.value.filter((rule) => rule.action === 'allow' || rule.action === 'limit').length,
)
const denyCount = computed(
  () => rules.value.filter((rule) => rule.action === 'deny' || rule.action === 'reject').length,
)
const zoneOptions = computed(() =>
  (props.snapshot?.zones ?? []).map((zone) => ({ label: zone, value: zone })),
)
const backendTitle = computed(() => {
  if (!props.snapshot) return ''
  if (props.snapshot.backend === 'ufw') return 'UFW'
  if (props.snapshot.backend === 'firewalld') return 'firewalld'
  return '未检测到'
})

watch(
  () => props.initialKeyword,
  (next) => {
    if (typeof next === 'string') {
      keyword.value = next
    }
  },
)

watch(
  () => [props.draftRule, props.draftToken] as const,
  ([draft]) => {
    if (draft) {
      openAddModal(draft)
    }
  },
)

function actionLabel(action: FirewallAction) {
  switch (action) {
    case 'allow':
      return '允许'
    case 'deny':
      return '拒绝'
    case 'reject':
      return '拒回'
    case 'limit':
      return '限速'
  }
}

function actionTone(action: FirewallAction) {
  if (action === 'allow') return 'success'
  if (action === 'limit') return 'warning'
  return 'error'
}

function ruleTargetLabel(rule: FirewallRule) {
  if (rule.service && !rule.port) {
    return `service: ${rule.service}`
  }
  if (rule.port) {
    return rule.protocol === 'any' ? `${rule.port}` : `${rule.port}/${rule.protocol}`
  }
  return rule.raw
}

function openAddModal(draft?: FirewallDraftRule) {
  form.targetMode = 'port'
  form.port = draft?.port ?? ''
  form.service = ''
  form.protocol = draft?.protocol ?? 'tcp'
  form.action = draft?.action ?? 'allow'
  form.source = ''
  form.comment = draft?.comment ?? ''
  addModalVisible.value = true
}

function applyPreset(preset: (typeof quickPresets)[number]) {
  form.targetMode = 'port'
  form.port = preset.port
  form.protocol = preset.protocol
  form.action = 'allow'
  form.comment = preset.comment
}

function handleToggleSwitch(nextEnabled: boolean) {
  if (!props.snapshot || !props.connectionId) return
  if (nextEnabled) {
    ensureSshOnEnable.value = true
    enableModalVisible.value = true
    return
  }

  getUiApi().dialog.warning({
    title: '停用防火墙',
    content: `确认停用主机防火墙（${backendTitle.value}）？停用后所有监听全网卡的端口将不再受主机防火墙限制。`,
    positiveText: '停用',
    negativeText: '取消',
    onPositiveClick: () => runToggle(false, false),
  })
}

async function runToggle(enabled: boolean, ensureSshAllowed: boolean) {
  if (!props.connectionId) return
  toggling.value = true
  try {
    const updated = await firewallApi.toggle(props.connectionId, {
      enabled,
      ensureSshAllowed,
      zone: props.snapshot?.activeZone ?? undefined,
    })
    emit('updated', updated)
    enableModalVisible.value = false
    getUiApi().message.success(enabled ? '防火墙已启用' : '防火墙已停用')
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '切换防火墙状态失败。')
  } finally {
    toggling.value = false
  }
}

async function quickAllowSshPort() {
  if (!props.connectionId || !props.snapshot) return
  quickAllowingSsh.value = true
  try {
    const updated = await firewallApi.addRule(props.connectionId, {
      action: 'allow',
      port: String(props.snapshot.sshPort),
      protocol: 'tcp',
      comment: 'HostDeck SSH',
      zone: props.snapshot.activeZone ?? undefined,
    })
    emit('updated', updated)
    getUiApi().message.success(`已放行当前 SSH 端口 ${props.snapshot.sshPort}/tcp`)
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '放行 SSH 端口失败。')
  } finally {
    quickAllowingSsh.value = false
  }
}

async function submitAddRule(force = false) {
  if (!props.connectionId || !props.snapshot) return
  const payload = {
    action: form.action,
    port: form.targetMode === 'port' ? form.port.trim() : undefined,
    service: form.targetMode === 'service' ? form.service.trim() : undefined,
    protocol: form.protocol,
    source: form.source.trim() || undefined,
    comment: form.comment.trim() || undefined,
    zone: props.snapshot.activeZone ?? undefined,
    force,
  }
  if (!payload.port && !payload.service) {
    getUiApi().message.warning(
      form.targetMode === 'port' ? '请输入端口或端口范围' : '请输入预置服务名',
    )
    return
  }

  savingRule.value = true
  try {
    const updated = await firewallApi.addRule(props.connectionId, payload)
    emit('updated', updated)
    addModalVisible.value = false
    getUiApi().message.success('防火墙规则已添加')
  } catch (error) {
    const message = error instanceof Error ? error.message : '新增规则失败。'
    if (!force && message.includes('安全拦截')) {
      getUiApi().dialog.error({
        title: '高危 SSH 规则确认',
        content: message,
        positiveText: '仍要添加',
        negativeText: '取消',
        onPositiveClick: () => submitAddRule(true),
      })
    } else {
      getUiApi().message.error(message)
    }
  } finally {
    savingRule.value = false
  }
}

function confirmDeleteRule(rule: FirewallRule) {
  if (!props.connectionId || !props.snapshot) return
  const title = rule.isSshProtected ? '删除受保护的 SSH 规则' : '删除防火墙规则'
  const content = rule.isSshProtected
    ? `该规则覆盖当前 SSH 端口（${props.snapshot.sshPort}）。删除后若无其他放行规则，可能导致当前连接断开且无法重新登录。确认删除吗？`
    : `确认删除规则「${actionLabel(rule.action)} ${ruleTargetLabel(rule)}（来源：${rule.source}）」？`

  const openDialog = rule.isSshProtected ? getUiApi().dialog.error : getUiApi().dialog.warning
  openDialog({
    title,
    content,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => executeDeleteRule(rule, rule.isSshProtected),
  })
}

async function executeDeleteRule(rule: FirewallRule, force: boolean) {
  if (!props.connectionId || !props.snapshot) return
  deletingId.value = rule.id
  try {
    const updated = await firewallApi.deleteRule(props.connectionId, {
      id: rule.id,
      kind: rule.kind,
      port: rule.port,
      protocol: rule.protocol,
      service: rule.service,
      raw: rule.raw,
      zone: props.snapshot.activeZone ?? undefined,
      force,
    })
    emit('updated', updated)
    getUiApi().message.success('规则已删除')
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '删除规则失败。')
  } finally {
    deletingId.value = null
  }
}
</script>

<template>
  <div class="fw-tab flex h-full min-h-0 flex-col overflow-hidden" :class="{ 'is-dark': settingsStore.isDark }">
    <!-- Unavailable State -->
    <div
      v-if="snapshot && !snapshot.available"
      class="flex flex-1 flex-col items-center justify-center p-[24px]"
    >
      <NResult
        status="warning"
        title="未检测到受支持的防火墙"
        :description="snapshot.unavailableReason || '目标主机未安装 UFW 或 firewalld。'"
      >
        <template #footer>
          <NButton secondary @click="emit('refresh')">重新检测</NButton>
        </template>
      </NResult>
    </div>

    <template v-else-if="snapshot">
      <!-- Firewall Status & Action Strip -->
      <div class="fw-control-bar">
        <div class="flex flex-wrap items-center gap-[10px]">
          <span class="fw-state-pill" :class="snapshot.active ? 'active' : 'inactive'">
            <ShieldCheck v-if="snapshot.active" :size="14" />
            <ShieldOff v-else :size="14" />
            <span>{{ snapshot.active ? '已启用' : '未启用' }}</span>
          </span>

          <NTag size="small" :bordered="false">{{ backendTitle }}</NTag>

          <NSelect
            v-if="snapshot.backend === 'firewalld' && zoneOptions.length"
            :value="snapshot.activeZone"
            size="small"
            class="w-[136px]"
            :options="zoneOptions"
            @update:value="(z: string) => emit('refresh', z)"
          />

          <span v-if="snapshot.defaultIncoming" class="text-[12px] opacity-70">
            默认入站：{{ snapshot.defaultIncoming === 'allow' ? '允许' : '拒绝' }}
          </span>

          <span class="ssh-guard-chip" :class="snapshot.sshPortAllowed ? 'safe' : 'risk'">
            <Lock :size="11" />
            <span>SSH :{{ snapshot.sshPort }} {{ snapshot.sshPortAllowed ? '已保护' : '未放行' }}</span>
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-[10px]">
          <div class="flex items-center gap-[6px]">
            <span class="text-[12px] opacity-75">防火墙开关</span>
            <NSwitch
              size="small"
              :value="snapshot.active"
              :disabled="!snapshot.canManage"
              :loading="toggling"
              @update:value="handleToggleSwitch"
            />
          </div>

          <NButton
            size="small"
            type="primary"
            :disabled="!snapshot.canManage || (!snapshot.active && snapshot.backend === 'firewalld')"
            @click="openAddModal()"
          >
            <template #icon><Plus :size="14" /></template>
            新增规则
          </NButton>
        </div>
      </div>

      <!-- Contextual Safety Banners -->
      <div v-if="snapshot.active && !snapshot.sshPortAllowed" class="fw-banner tone-error">
        <AlertTriangle :size="14" class="flex-none" />
        <span class="flex-1 text-[12px]">
          未检测到针对当前 SSH 端口（{{ snapshot.sshPort }}/tcp）的放行规则，断开后可能无法重新连接。
        </span>
        <NButton
          size="tiny"
          type="error"
          secondary
          :disabled="!snapshot.canManage"
          :loading="quickAllowingSsh"
          @click="quickAllowSshPort"
        >
          立即放行 SSH :{{ snapshot.sshPort }}
        </NButton>
      </div>

      <div
        v-if="snapshot.dockerRunning && snapshot.backend === 'ufw' && snapshot.active"
        class="fw-banner tone-info"
      >
        <Info :size="14" class="flex-none" />
        <span class="text-[12px]">
          检测到 Docker 正在运行：容器映射到 0.0.0.0 的端口默认会通过 iptables NAT 链绕过 UFW 入站规则；云主机还需同步检查云厂商安全组。
        </span>
      </div>

      <div v-if="!snapshot.canManage" class="fw-banner tone-warning">
        <ShieldAlert :size="14" class="flex-none" />
        <span class="text-[12px]">
          当前 SSH 用户非 root 且未配置免密 sudo，防火墙仅支持只读查看。
        </span>
      </div>

      <!-- Rule Filter Toolbar -->
      <div class="fw-filter-bar">
        <div class="flex items-center gap-[4px]">
          <button
            type="button"
            class="fw-pill"
            :class="{ active: actionFilter === 'any' }"
            @click="actionFilter = 'any'"
          >
            <span>全部</span>
            <strong>{{ rules.length }}</strong>
          </button>
          <button
            type="button"
            class="fw-pill tone-success"
            :class="{ active: actionFilter === 'allow' }"
            @click="actionFilter = actionFilter === 'allow' ? 'any' : 'allow'"
          >
            <span>允许</span>
            <strong>{{ allowCount }}</strong>
          </button>
          <button
            type="button"
            class="fw-pill tone-error"
            :class="{ active: actionFilter === 'deny' }"
            @click="actionFilter = actionFilter === 'deny' ? 'any' : 'deny'"
          >
            <span>拒绝</span>
            <strong>{{ denyCount }}</strong>
          </button>
        </div>

        <NInput
          v-model:value="keyword"
          :clearable="Boolean(keyword)"
          size="small"
          class="w-[244px]"
          placeholder="端口 / 来源 / 备注"
        >
          <template #prefix><Search :size="13" class="opacity-55" /></template>
        </NInput>
      </div>

      <!-- Rule Table List -->
      <div class="fw-list-head">
        <span>策略</span>
        <span>目标端口 / 服务</span>
        <span>来源</span>
        <span>备注</span>
        <span class="text-right">操作</span>
      </div>

      <NSpin :show="loading" class="min-h-0 flex-1" content-class="h-full">
        <div v-if="filteredRules.length" class="app-scrollbar h-full overflow-y-auto">
          <div v-for="rule in filteredRules" :key="rule.id" class="fw-row">
            <div>
              <span class="action-pill" :class="`tone-${actionTone(rule.action)}`">
                <i class="action-dot" aria-hidden="true" />
                <span>{{ actionLabel(rule.action) }}</span>
              </span>
            </div>

            <div class="flex min-w-0 items-center gap-[6px]">
              <span class="truncate font-mono text-[13px] font-600">
                {{ ruleTargetLabel(rule) }}
              </span>
              <span v-if="rule.ipv6" class="tiny-chip">v6</span>
              <span v-if="rule.isSshProtected" class="ssh-badge">
                <Lock :size="10" />
                <span>当前 SSH</span>
              </span>
            </div>

            <div class="truncate font-mono text-[12px] opacity-80" :title="rule.source">
              {{ rule.source }}
            </div>

            <div class="truncate text-[12px] opacity-70" :title="rule.comment || ''">
              {{ rule.comment || '—' }}
            </div>

            <div class="flex justify-end">
              <NButton
                size="tiny"
                quaternary
                type="error"
                :disabled="!snapshot.canManage"
                :loading="deletingId === rule.id"
                aria-label="删除规则"
                @click="confirmDeleteRule(rule)"
              >
                <template #icon><Trash2 :size="13" /></template>
                删除
              </NButton>
            </div>
          </div>
        </div>

        <div
          v-else-if="!loading"
          class="flex h-full flex-col items-center justify-center gap-[8px] p-[24px] text-center opacity-65"
        >
          <Shield :size="28" :stroke-width="1.5" />
          <span class="text-[13px]">
            {{
              !snapshot.active
                ? '防火墙尚未启用，启用后将在此展示生效规则'
                : keyword.trim() || actionFilter !== 'any'
                  ? '没有匹配的防火墙规则'
                  : '当前暂无入站规则'
            }}
          </span>
        </div>
      </NSpin>
    </template>

    <!-- Enable Firewall Modal with SSH Protection -->
    <NModal
      v-model:show="enableModalVisible"
      preset="card"
      title="启用主机防火墙"
      class="max-w-[440px]"
    >
      <div class="flex flex-col gap-[12px] text-[13px] leading-relaxed">
        <div>
          即将启用 <strong>{{ backendTitle }}</strong> 防火墙。为防止启用后立即断开当前 SSH 管理连接，请确认 SSH 端口放行设置：
        </div>
        <NCheckbox v-model:checked="ensureSshOnEnable">
          启用前自动放行当前 SSH 端口（<strong>{{ snapshot?.sshPort ?? 22 }}/tcp</strong>）
        </NCheckbox>
      </div>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <NButton @click="enableModalVisible = false">取消</NButton>
          <NButton
            type="primary"
            :loading="toggling"
            @click="runToggle(true, ensureSshOnEnable)"
          >
            确认启用
          </NButton>
        </div>
      </template>
    </NModal>

    <!-- Add Rule Modal -->
    <NModal
      v-model:show="addModalVisible"
      preset="card"
      title="新增防火墙规则"
      class="max-w-[480px]"
    >
      <div class="mb-[12px] flex flex-wrap gap-[6px]">
        <NButton
          v-for="preset in quickPresets"
          :key="preset.label"
          size="tiny"
          secondary
          @click="applyPreset(preset)"
        >
          {{ preset.label }}
        </NButton>
      </div>

      <NForm label-placement="top" size="small">
        <NFormItem v-if="snapshot?.backend === 'firewalld'" label="规则类型">
          <NRadioGroup v-model:value="form.targetMode">
            <NRadio value="port">端口 / 范围</NRadio>
            <NRadio value="service">预置服务名</NRadio>
          </NRadioGroup>
        </NFormItem>

        <div class="grid grid-cols-2 gap-[10px]">
          <NFormItem v-if="form.targetMode === 'port'" label="端口或范围">
            <NInput v-model:value="form.port" placeholder="例如 8080 或 8000:8010" />
          </NFormItem>
          <NFormItem v-else label="预置服务名">
            <NInput v-model:value="form.service" placeholder="例如 http、https、ssh" />
          </NFormItem>

          <NFormItem label="协议">
            <NSelect
              v-model:value="form.protocol"
              :options="[
                { label: 'TCP', value: 'tcp' },
                { label: 'UDP', value: 'udp' },
                { label: 'TCP + UDP', value: 'any' },
              ]"
            />
          </NFormItem>
        </div>

        <div class="grid grid-cols-2 gap-[10px]">
          <NFormItem label="动作">
            <NSelect
              v-model:value="form.action"
              :options="[
                { label: '允许 (ALLOW)', value: 'allow' },
                { label: '拒绝 (DENY)', value: 'deny' },
                { label: '拒回 (REJECT)', value: 'reject' },
                { label: '限速 (LIMIT)', value: 'limit' },
              ]"
            />
          </NFormItem>

          <NFormItem label="来源 IP / CIDR（可选）">
            <NInput v-model:value="form.source" placeholder="留空表示全部来源" />
          </NFormItem>
        </div>

        <NFormItem v-if="snapshot?.backend === 'ufw'" label="备注（可选）">
          <NInput v-model:value="form.comment" placeholder="例如：业务 API 端口" />
        </NFormItem>
      </NForm>

      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <NButton @click="addModalVisible = false">取消</NButton>
          <NButton type="primary" :loading="savingRule" @click="submitAddRule(false)">
            添加规则
          </NButton>
        </div>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.fw-control-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
  background: rgba(148, 163, 184, 0.04);
}

.fw-state-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}

.fw-state-pill.active {
  background: rgba(34, 197, 94, 0.14);
  color: #15803d;
}
.is-dark .fw-state-pill.active {
  color: #4ade80;
}

.fw-state-pill.inactive {
  background: rgba(148, 163, 184, 0.18);
  color: var(--app-text-secondary);
}

.ssh-guard-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
}

.ssh-guard-chip.safe {
  background: rgba(59, 130, 246, 0.11);
  color: #1d4ed8;
}
.is-dark .ssh-guard-chip.safe {
  color: #60a5fa;
}

.ssh-guard-chip.risk {
  background: rgba(239, 68, 68, 0.14);
  color: #b91c1c;
}
.is-dark .ssh-guard-chip.risk {
  color: #f87171;
}

.fw-banner {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  padding: 8px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.fw-banner.tone-error {
  background: rgba(239, 68, 68, 0.1);
  color: #b91c1c;
}
.is-dark .fw-banner.tone-error {
  color: #fca5a5;
}

.fw-banner.tone-warning {
  background: rgba(245, 158, 11, 0.1);
  color: #b45309;
}
.is-dark .fw-banner.tone-warning {
  color: #fbbf24;
}

.fw-banner.tone-info {
  background: rgba(59, 130, 246, 0.08);
  color: var(--app-text-secondary);
}

.fw-filter-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.fw-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.12);
  color: var(--app-text-secondary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}

.fw-pill strong {
  font-weight: 700;
  color: var(--app-text-primary);
}

.fw-pill.active {
  border-color: var(--app-primary-border);
  background: var(--app-primary-soft);
  color: var(--app-text-primary);
}

.fw-list-head,
.fw-row {
  display: grid;
  grid-template-columns: 88px minmax(160px, 1.2fr) minmax(130px, 1fr) minmax(110px, 1fr) 76px;
  align-items: center;
  gap: 12px;
  padding: 0 18px;
}

.fw-list-head {
  flex: 0 0 auto;
  height: 34px;
  border-bottom: 1px solid var(--app-border-subtle);
  background: rgba(148, 163, 184, 0.05);
  font-size: 11px;
  font-weight: 600;
  color: var(--app-text-secondary);
}

.fw-row {
  min-height: 48px;
  padding-top: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--app-border-subtle);
  transition: background-color 0.14s ease;
}

.fw-row:hover {
  background: rgba(148, 163, 184, 0.07);
}

.action-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
}

.action-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.action-pill.tone-success {
  color: #15803d;
}
.is-dark .action-pill.tone-success {
  color: #4ade80;
}
.action-pill.tone-success .action-dot {
  background: #22c55e;
}

.action-pill.tone-error {
  color: #b91c1c;
}
.is-dark .action-pill.tone-error {
  color: #f87171;
}
.action-pill.tone-error .action-dot {
  background: #ef4444;
}

.action-pill.tone-warning {
  color: #b45309;
}
.is-dark .action-pill.tone-warning {
  color: #fbbf24;
}
.action-pill.tone-warning .action-dot {
  background: #f59e0b;
}

.tiny-chip {
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(148, 163, 184, 0.16);
  color: var(--app-text-secondary);
}

.ssh-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}

.is-dark .ssh-badge {
  color: #fbbf24;
}
</style>
