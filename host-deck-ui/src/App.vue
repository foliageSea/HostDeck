<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  dateZhCN,
  NConfigProvider,
  NDialogProvider,
  NGlobalStyle,
  NLoadingBarProvider,
  NMessageProvider,
  NNotificationProvider,
  zhCN,
} from 'naive-ui'
import UiApiBridge from '@/components/common/UiApiBridge.vue'
import DesktopShell from '@/components/os/DesktopShell.vue'
import DesktopTransitionLoading from '@/components/os/DesktopTransitionLoading.vue'
import LoginScreen from '@/components/os/LoginScreen.vue'
import AccessLoginScreen from '@/components/os/AccessLoginScreen.vue'
import { useAccessStore } from '@/stores/access'
import { useDesktopStore } from '@/stores/desktop'
import { useSshStore } from '@/stores/ssh'
import { useUploadCenterStore } from '@/stores/upload-center'
import { useSuppressNativeTitles } from '@/hooks/useSuppressNativeTitles'
import { useTheme } from '@/hooks/useTheme'

const sshStore = useSshStore()
const accessStore = useAccessStore()
const desktopStore = useDesktopStore()
const uploadCenterStore = useUploadCenterStore()
const desktopTransitionVisible = ref(false)
const loginScreen = ref<InstanceType<typeof LoginScreen> | null>(null)
const desktopTransitionTarget = ref({ endpoint: '', serverName: '远程主机' })
const desktopTransitionStartedAt = ref(0)
const DESKTOP_TRANSITION_MIN_DURATION = 1200
const DESKTOP_PRELOAD_MIN_DURATION = 600
let unsubscribeElectronWindowState: (() => void) | undefined
let desktopTransitionTimer: number | undefined

useSuppressNativeTitles()
const { theme, themeOverrides } = useTheme()

watch(
  () => sshStore.isConnected,
  (isConnected) => {
    if (!isConnected) {
      desktopStore.reset()
      handleConnectionError()
    }
  },
)

watch(
  () => sshStore.connectionId,
  (nextConnectionId, prevConnectionId) => {
    if (!nextConnectionId || !prevConnectionId || nextConnectionId === prevConnectionId) {
      return
    }

    for (const desktopWindow of desktopStore.windows) {
      if (desktopWindow.props?.connectionId === prevConnectionId) {
        desktopStore.updateWindowProps(desktopWindow.id, { connectionId: nextConnectionId })
      }
    }
  },
)

function handleConnectionStart(target: { endpoint: string; serverName: string }) {
  window.clearTimeout(desktopTransitionTimer)
  desktopTransitionTimer = undefined
  desktopTransitionTarget.value = target
  desktopTransitionStartedAt.value = performance.now()
  desktopTransitionVisible.value = true
}

function handleConnectionError() {
  window.clearTimeout(desktopTransitionTimer)
  desktopTransitionTimer = undefined
  desktopTransitionVisible.value = false
}

function handleDesktopReady() {
  if (!desktopTransitionVisible.value) return

  const elapsed = performance.now() - desktopTransitionStartedAt.value
  const remainingDuration = Math.max(
    DESKTOP_PRELOAD_MIN_DURATION,
    DESKTOP_TRANSITION_MIN_DURATION - elapsed,
  )
  window.clearTimeout(desktopTransitionTimer)
  desktopTransitionTimer = window.setTimeout(() => {
    desktopTransitionVisible.value = false
    desktopTransitionTimer = undefined
  }, remainingDuration)
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (uploadCenterStore.activeTaskCount <= 0) {
    return
  }

  event.preventDefault()
  event.returnValue = ''
}

onMounted(async () => {
  window.addEventListener('beforeunload', handleBeforeUnload)

  const electronWindow = window.hostDeck?.window
  if (!electronWindow) {
    return
  }

  desktopStore.setElectronWindowState(await electronWindow.getState())
  unsubscribeElectronWindowState = electronWindow.onStateChanged((state) => {
    desktopStore.setElectronWindowState(state)
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.clearTimeout(desktopTransitionTimer)
  unsubscribeElectronWindowState?.()
})
</script>

<template>
  <NConfigProvider
    :theme="theme"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <NLoadingBarProvider>
      <NDialogProvider>
        <NNotificationProvider>
          <NMessageProvider>
            <NGlobalStyle />
            <UiApiBridge />
            <div class="app-root min-h-screen">
              <Transition name="fade" mode="out-in">
                <AccessLoginScreen v-if="!accessStore.authenticated" />
                <DesktopShell v-else-if="sshStore.isConnected" @ready="handleDesktopReady" />
                <LoginScreen
                  v-else
                  ref="loginScreen"
                  @connection-start="handleConnectionStart"
                  @connection-error="handleConnectionError"
                  @connection-cancel="handleConnectionError"
                />
              </Transition>
              <DesktopTransitionLoading
                :show="desktopTransitionVisible"
                :server-name="desktopTransitionTarget.serverName"
                :endpoint="desktopTransitionTarget.endpoint"
                :cancellable="!sshStore.isConnected"
                @cancel="loginScreen?.cancelConnection()"
              />
            </div>
          </NMessageProvider>
        </NNotificationProvider>
      </NDialogProvider>
    </NLoadingBarProvider>
  </NConfigProvider>
</template>
