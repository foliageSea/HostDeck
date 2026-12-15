<script setup lang="ts">
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { Renew, WarningAlt } from '@vicons/carbon'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import { formatSshDisconnectReason, useSshStore } from '@/stores/ssh'

const sshStore = useSshStore()
const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()

const reasonText = computed(() => formatSshDisconnectReason(sshStore.sshDisconnectReason))

const titleText = computed(() => {
  if (sshStore.sshReconnecting) {
    const attempt = Math.max(1, sshStore.sshReconnectAttempt)
    return `正在重连 SSH（第 ${attempt}/${sshStore.sshMaxAutoReconnectAttempts} 次）...`
  }

  return 'SSH 连接已断开，已保留当前桌面窗口'
})

const subtitleText = computed(() => {
  if (sshStore.sshReconnectError) {
    return `${reasonText.value} · ${sshStore.sshReconnectError}`
  }

  return reasonText.value
})

function handleReconnect() {
  void sshStore.reconnectSsh()
}

function handleBackToLogin() {
  desktopStore.reset()
  void sshStore.clearSession()
}
</script>

<template>
  <Transition name="fade">
    <div
      v-if="sshStore.sshLost"
      role="status"
      aria-live="polite"
      data-ssh-reconnect-banner
      class="app-radius-card fixed left-1/2 top-[calc(var(--desktop-topbar-height,40px)+12px)] z-[10000] flex max-w-[min(680px,calc(100vw-24px))] -translate-x-1/2 flex-wrap items-center justify-between gap-[12px] border px-[14px] py-[10px] backdrop-blur-[18px]"
      :class="
        settingsStore.isDark
          ? 'border-[rgba(251,191,36,0.28)] bg-[rgba(15,23,42,0.92)] text-[#f1f5f9] shadow-[0_18px_48px_rgba(2,6,23,0.48)]'
          : 'border-[rgba(217,119,6,0.26)] bg-[rgba(248,249,251,0.96)] text-[#1e293b] shadow-[0_18px_48px_rgba(15,23,42,0.16)]'
      "
    >
      <div class="flex min-w-0 flex-1 items-center gap-[10px]">
        <div
          class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full"
          :class="
            sshStore.sshReconnecting
              ? settingsStore.isDark
                ? 'bg-[rgba(245,158,11,0.18)] text-amber-300'
                : 'bg-[rgba(245,158,11,0.14)] text-amber-600'
              : settingsStore.isDark
                ? 'bg-[rgba(244,63,94,0.18)] text-rose-300'
                : 'bg-[rgba(225,29,72,0.12)] text-rose-600'
          "
        >
          <Renew v-if="sshStore.sshReconnecting" class="h-[16px] w-[16px] animate-spin" />
          <WarningAlt v-else class="h-[16px] w-[16px]" />
        </div>
        <div class="min-w-0">
          <div class="truncate text-[13px] font-600 leading-[1.35]">
            {{ titleText }}
          </div>
          <div
            class="truncate text-[12px] leading-[1.35]"
            :class="settingsStore.isDark ? 'text-slate-300' : 'text-[#526071]'"
            :title="subtitleText"
          >
            {{ subtitleText }}
          </div>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-[8px]">
        <NButton
          v-if="sshStore.canAutoReconnect"
          size="small"
          type="primary"
          :loading="sshStore.sshReconnecting"
          data-ssh-reconnect-action
          @click="handleReconnect"
        >
          立即重连
        </NButton>
        <NButton size="small" secondary data-ssh-logout-action @click="handleBackToLogin">
          返回登录页
        </NButton>
      </div>
    </div>
  </Transition>
</template>
