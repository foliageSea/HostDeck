<script setup lang="ts">
import { computed } from 'vue'
import {
  Activity,
  ArrowUpRight,
  Box,
  Copy,
  ExternalLink,
  Globe,
  Lock,
  Network,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Terminal,
  Trash2,
  X,
} from '@lucide/vue'
import type { FirewallBackend } from '@/api/firewall'
import type { PortForwardRule } from '@/api/port-forward'
import type { ListeningPort } from '@/api/ports'
import {
  resolvePortForwardHttpUrl,
  resolvePortForwardTcpAddress,
} from '@/lib/egress-host'
import { getUiApi } from '@/lib/ui'
import { useSettingsStore } from '@/stores/settings'
import {
  formatListeningEndpoint,
  resolveForwardTargetHost,
  type PortFirewallStatus,
} from '../helpers'

const props = defineProps<{
  port: ListeningPort | null
  matchedForwards: PortForwardRule[]
  firewallStatus?: PortFirewallStatus
  firewallBackend?: FirewallBackend
  firewallCanManage?: boolean
  hasConnection: boolean
  forwarding: boolean
  killing: boolean
  closable?: boolean
}>()

const emit = defineEmits<{
  close: []
  openProcess: [pid: number]
  openDocker: [containerName: string]
  createHttpForward: [port: ListeningPort]
  openHttpForward: [rule: PortForwardRule]
  openTcpForward: [port: ListeningPort]
  killProcess: [port: ListeningPort]
  allowInFirewall: [port: ListeningPort]
  inspectFirewall: [port: ListeningPort]
}>()

const settingsStore = useSettingsStore()

const endpointText = computed(() => (props.port ? formatListeningEndpoint(props.port) : ''))
const runningHttpRule = computed(
  () =>
    props.matchedForwards.find(
      (rule) => rule.protocol === 'http' && rule.status === 'running' && Boolean(rule.accessPath),
    ) ?? null,
)

const exposureMeta = computed(() => {
  if (!props.port) return null
  if (props.port.exposure === 'all') {
    return {
      label: '全网卡暴露',
      tone: 'warning' as const,
      hint: '监听所有网络接口，若防火墙放行则外部可访问',
    }
  }
  if (props.port.exposure === 'loopback') {
    return {
      label: '仅本机回环',
      tone: 'info' as const,
      hint: '仅宿主机本地可访问，可通过端口转发访问',
    }
  }
  return {
    label: '指定网卡',
    tone: 'neutral' as const,
    hint: `仅绑定于 ${props.port.address}`,
  }
})

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    getUiApi().message.success(`${label}已复制`)
  } catch {
    getUiApi().message.error(`复制${label}失败`)
  }
}

function formatRuleAddress(rule: PortForwardRule) {
  if (rule.protocol === 'http' && rule.accessPath) {
    return resolvePortForwardHttpUrl(rule.accessPath, settingsStore.customEgressIp)
  }
  return resolvePortForwardTcpAddress(rule.bindHost, rule.localPort, settingsStore.customEgressIp)
}
</script>

<template>
  <aside
    class="port-inspector flex h-full min-h-0 flex-col"
    :class="{ 'is-dark': settingsStore.isDark }"
    aria-label="端口详情"
  >
    <div v-if="!port" class="flex flex-1 flex-col items-center justify-center gap-[10px] p-[24px] text-center opacity-60">
      <Network :size="28" :stroke-width="1.5" />
      <span class="text-[13px]">选择左侧端口查看详情与操作</span>
    </div>

    <template v-else>
      <div class="inspector-hero">
        <div class="flex items-start justify-between gap-[8px]">
          <div class="min-w-0">
            <div class="flex items-baseline gap-[6px]">
              <span class="inspector-port-number">:{{ port.port }}</span>
              <span class="inspector-proto">{{ port.protocol.toUpperCase() }}</span>
              <span class="inspector-proto">IPv{{ port.ipVersion }}</span>
            </div>
            <div class="mt-[4px] flex items-center gap-[6px]">
              <span class="inspector-endpoint truncate" :title="endpointText">{{ endpointText }}</span>
              <NTooltip>
                <template #trigger>
                  <button
                    type="button"
                    class="inspector-icon-btn"
                    aria-label="复制监听地址"
                    @click="copyText(endpointText, '监听地址')"
                  >
                    <Copy :size="13" />
                  </button>
                </template>
                复制地址
              </NTooltip>
            </div>
          </div>
          <button
            v-if="closable"
            type="button"
            class="inspector-icon-btn"
            aria-label="关闭详情面板"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </div>

        <div v-if="exposureMeta" class="inspector-exposure" :class="`tone-${exposureMeta.tone}`">
          <Globe v-if="port.exposure === 'all'" :size="14" class="flex-none" />
          <Lock v-else-if="port.exposure === 'loopback'" :size="14" class="flex-none" />
          <Network v-else :size="14" class="flex-none" />
          <div class="min-w-0">
            <div class="text-[12px] font-600 leading-tight">{{ exposureMeta.label }}</div>
            <div class="mt-[2px] text-[11px] opacity-80 leading-snug">{{ exposureMeta.hint }}</div>
          </div>
        </div>
      </div>

      <div class="inspector-body app-scrollbar">
        <!-- Firewall Status Linkage Section -->
        <section
          v-if="port.exposure !== 'loopback' && firewallStatus && firewallStatus !== 'unavailable'"
          class="inspector-section"
        >
          <header class="inspector-section-title">
            <Shield :size="14" />
            <span>主机防火墙</span>
            <span v-if="firewallBackend && firewallBackend !== 'none'" class="ml-auto font-mono text-[11px] opacity-65">
              {{ firewallBackend.toUpperCase() }}
            </span>
          </header>
          <div class="inspector-card flex items-center justify-between gap-[8px]">
            <div class="flex min-w-0 items-center gap-[6px]">
              <ShieldCheck
                v-if="firewallStatus === 'allowed'"
                :size="15"
                class="flex-none text-[#22c55e]"
              />
              <ShieldAlert
                v-else-if="firewallStatus === 'blocked'"
                :size="15"
                class="flex-none text-[#f59e0b]"
              />
              <ShieldOff v-else :size="15" class="flex-none opacity-55" />
              <span class="truncate text-[12px] font-600">
                {{
                  firewallStatus === 'allowed'
                    ? '规则已放行入站'
                    : firewallStatus === 'blocked'
                      ? '入站未放行'
                      : '防火墙未启用'
                }}
              </span>
            </div>
            <div class="flex flex-none items-center gap-[6px]">
              <NButton
                v-if="firewallStatus === 'blocked' && firewallCanManage"
                size="tiny"
                type="primary"
                secondary
                @click="emit('allowInFirewall', port)"
              >
                放行端口
              </NButton>
              <NButton size="tiny" quaternary @click="emit('inspectFirewall', port)">
                {{ firewallStatus === 'inactive' ? '去配置' : '查看规则' }}
              </NButton>
            </div>
          </div>
        </section>

        <!-- Docker Container Section -->
        <section v-if="port.dockerContainer" class="inspector-section">
          <header class="inspector-section-title">
            <Box :size="14" />
            <span>Docker 容器</span>
          </header>
          <div class="inspector-card">
            <div class="flex items-center justify-between gap-[8px]">
              <strong class="truncate text-[13px]">{{ port.dockerContainer.name }}</strong>
              <NTag size="tiny" :bordered="false" type="info">
                → :{{ port.dockerContainer.containerPort }}
              </NTag>
            </div>
            <div class="mt-[4px] truncate font-mono text-[11px] opacity-70" :title="port.dockerContainer.image">
              {{ port.dockerContainer.image }}
            </div>
            <NButton
              class="mt-[10px]"
              block
              size="small"
              secondary
              type="primary"
              @click="emit('openDocker', port.dockerContainer.name)"
            >
              <template #icon><ArrowUpRight :size="14" /></template>
              在 Docker 中查看
            </NButton>
          </div>
        </section>

        <!-- Process Section -->
        <section class="inspector-section">
          <header class="inspector-section-title">
            <Activity :size="14" />
            <span>宿主机进程</span>
          </header>

          <div v-if="port.pid !== null" class="inspector-card">
            <dl class="inspector-kv">
              <div>
                <dt>进程名</dt>
                <dd>{{ port.processName || '—' }}</dd>
              </div>
              <div>
                <dt>PID</dt>
                <dd class="font-mono">{{ port.pid }}</dd>
              </div>
              <div>
                <dt>用户</dt>
                <dd>{{ port.user || '—' }}</dd>
              </div>
              <div>
                <dt>状态</dt>
                <dd class="font-mono">{{ port.state }}</dd>
              </div>
            </dl>

            <div v-if="port.command" class="inspector-command-box">
              <div class="flex items-center justify-between gap-[6px] mb-[4px]">
                <span class="flex items-center gap-[4px] text-[11px] opacity-65">
                  <Terminal :size="12" />
                  命令行
                </span>
                <button
                  type="button"
                  class="inspector-icon-btn"
                  aria-label="复制命令行"
                  @click="copyText(port.command, '命令行')"
                >
                  <Copy :size="12" />
                </button>
              </div>
              <code class="inspector-command-text">{{ port.command }}</code>
            </div>

            <div class="mt-[10px] grid grid-cols-2 gap-[8px]">
              <NButton size="small" secondary @click="emit('openProcess', port.pid)">
                <template #icon><ArrowUpRight :size="14" /></template>
                定位进程
              </NButton>
              <NButton
                size="small"
                secondary
                type="error"
                :disabled="!hasConnection"
                :loading="killing"
                @click="emit('killProcess', port)"
              >
                <template #icon><Trash2 :size="14" /></template>
                结束进程
              </NButton>
            </div>
          </div>

          <div v-else class="inspector-card inspector-limited">
            <ShieldAlert :size="15" class="flex-none text-[#f59e0b]" />
            <span class="text-[12px] leading-snug">
              当前用户无权读取此端口的进程 PID，需 root 或免密 sudo。
            </span>
          </div>
        </section>

        <!-- Port Forwarding Section -->
        <section v-if="port.protocol === 'tcp'" class="inspector-section">
          <header class="inspector-section-title">
            <ExternalLink :size="14" />
            <span>端口转发</span>
            <span class="ml-auto font-mono text-[11px] opacity-60">
              {{ resolveForwardTargetHost(port) }}:{{ port.port }}
            </span>
          </header>

          <div class="inspector-card">
            <div v-if="matchedForwards.length" class="mb-[10px] flex flex-col gap-[6px]">
              <div
                v-for="rule in matchedForwards"
                :key="rule.id"
                class="inspector-forward-item"
              >
                <div class="flex items-center justify-between gap-[6px]">
                  <span class="truncate text-[12px] font-600">{{ rule.name }}</span>
                  <NTag
                    size="tiny"
                    :bordered="false"
                    :type="rule.status === 'running' ? 'success' : 'default'"
                  >
                    {{ rule.protocol.toUpperCase() }} ·
                    {{ rule.status === 'running' ? '运行中' : '已停止' }}
                  </NTag>
                </div>
                <div class="mt-[4px] flex items-center justify-between gap-[6px]">
                  <a
                    v-if="rule.protocol === 'http' && rule.status === 'running' && rule.accessPath"
                    :href="formatRuleAddress(rule)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inspector-link truncate"
                    :title="formatRuleAddress(rule)"
                  >
                    {{ formatRuleAddress(rule) }}
                  </a>
                  <span v-else class="truncate font-mono text-[11px] opacity-75">
                    {{ formatRuleAddress(rule) }}
                  </span>
                  <button
                    type="button"
                    class="inspector-icon-btn"
                    aria-label="复制转发地址"
                    @click="copyText(formatRuleAddress(rule), '转发地址')"
                  >
                    <Copy :size="12" />
                  </button>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-[8px]">
              <NButton
                v-if="runningHttpRule"
                size="small"
                type="success"
                @click="emit('openHttpForward', runningHttpRule)"
              >
                <template #icon><ExternalLink :size="14" /></template>
                打开 HTTP
              </NButton>
              <NButton
                v-else
                size="small"
                type="primary"
                :disabled="!hasConnection"
                :loading="forwarding"
                @click="emit('createHttpForward', port)"
              >
                <template #icon><ExternalLink :size="14" /></template>
                HTTP 转发
              </NButton>

              <NButton
                size="small"
                secondary
                :disabled="!hasConnection"
                @click="emit('openTcpForward', port)"
              >
                <template #icon><Network :size="14" /></template>
                TCP 转发
              </NButton>
            </div>
          </div>
        </section>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.port-inspector {
  border-left: 1px solid var(--app-border-subtle);
  background: rgba(248, 250, 252, 0.52);
}

.port-inspector.is-dark {
  background: rgba(15, 23, 42, 0.42);
}

.inspector-hero {
  flex: 0 0 auto;
  padding: 16px 16px 14px;
  border-bottom: 1px solid var(--app-border-subtle);
}

.inspector-port-number {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.inspector-proto {
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(148, 163, 184, 0.16);
  color: var(--app-text-secondary);
}

.inspector-endpoint {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: var(--app-text-secondary);
  user-select: text;
}

.inspector-icon-btn {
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
  transition: background-color 0.15s ease, color 0.15s ease;
}

.inspector-icon-btn:hover {
  background: rgba(148, 163, 184, 0.18);
  color: var(--app-text-primary);
}

.inspector-exposure {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
  padding: 9px 10px;
  border-radius: 10px;
}

.inspector-exposure.tone-warning {
  background: rgba(245, 158, 11, 0.12);
  color: #b45309;
}

.is-dark .inspector-exposure.tone-warning {
  background: rgba(245, 158, 11, 0.14);
  color: #fbbf24;
}

.inspector-exposure.tone-info {
  background: rgba(59, 130, 246, 0.11);
  color: #1d4ed8;
}

.is-dark .inspector-exposure.tone-info {
  background: rgba(59, 130, 246, 0.15);
  color: #60a5fa;
}

.inspector-exposure.tone-neutral {
  background: rgba(148, 163, 184, 0.14);
  color: var(--app-text-secondary);
}

.inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.inspector-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--app-text-secondary);
}

.inspector-card {
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--app-border-subtle);
  background: var(--app-surface-card);
}

.inspector-limited {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--app-text-secondary);
}

.inspector-kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
  margin: 0;
}

.inspector-kv dt {
  font-size: 11px;
  color: var(--app-text-secondary);
}

.inspector-kv dd {
  margin: 2px 0 0;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inspector-command-box {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.05);
}

.is-dark .inspector-command-box {
  background: rgba(2, 6, 23, 0.55);
}

.inspector-command-text {
  display: block;
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.5;
  word-break: break-all;
  user-select: text;
  max-height: 96px;
  overflow-y: auto;
}

.inspector-forward-item {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(148, 163, 184, 0.09);
}

.inspector-link {
  font-family: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--app-primary-color);
  text-decoration: none;
}

.inspector-link:hover {
  text-decoration: underline;
}
</style>
