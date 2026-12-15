<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Minus, Square, X } from '@lucide/vue'
import { useDesktop as useDesktopStore, useDesktopPreferences as useSettingsStore } from './context'
import type { WindowAction, WindowState } from '../core/types'

const props = defineProps<{
  window: WindowState
}>()

const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()
const isDragging = ref(false)
const isResizing = ref(false)
let dragOffsetX = 0
let dragOffsetY = 0
let activePointerId: number | undefined
let captureTarget: HTMLElement | undefined
type ResizeDirection = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw'

const resizeHandles: { direction: ResizeDirection; class: string }[] = [
  { direction: 'n', class: 'left-[14px] right-[14px] top-0 h-[8px] cursor-n-resize' },
  { direction: 'e', class: 'bottom-[14px] right-0 top-[14px] w-[8px] cursor-e-resize' },
  { direction: 's', class: 'bottom-0 left-[14px] right-[14px] h-[8px] cursor-s-resize' },
  { direction: 'w', class: 'bottom-[14px] left-0 top-[14px] w-[8px] cursor-w-resize' },
  { direction: 'ne', class: 'right-0 top-0 h-[14px] w-[14px] cursor-ne-resize' },
  { direction: 'se', class: 'bottom-0 right-0 h-[14px] w-[14px] cursor-nwse-resize' },
  { direction: 'sw', class: 'bottom-0 left-0 h-[14px] w-[14px] cursor-sw-resize' },
  { direction: 'nw', class: 'left-0 top-0 h-[14px] w-[14px] cursor-nw-resize' },
]

let resizeStartX = 0
let resizeStartY = 0
let resizeStartWidth = 0
let resizeStartHeight = 0
let resizeStartClientX = 0
let resizeStartClientY = 0
let resizeDirection: ResizeDirection = 'se'

const isActive = computed(() => desktopStore.activeWindowId === props.window.id)

const windowStyle = computed(() => {
  if (props.window.isMaximized) {
    return {
      bottom: '0',
      left: '0',
      right: '0',
      top: '0',
      zIndex: props.window.zIndex,
    }
  }

  return {
    border:
      settingsStore.isDark && settingsStore.darkWindowBorder
        ? isActive.value
          ? '1px solid var(--app-primary-color)'
          : '1px solid rgba(148, 163, 184, 0.24)'
        : undefined,
    height: `${props.window.height}px`,
    left: `${props.window.x}px`,
    minHeight: `${props.window.minHeight}px`,
    minWidth: `${props.window.minWidth}px`,
    top: `${props.window.y}px`,
    width: `${props.window.width}px`,
    zIndex: props.window.zIndex,
  }
})
const isMacWindowControls = computed(() => settingsStore.windowControlsStyle === 'mac')
// Window chrome lives on the root node so the blur has exactly one surface. A separate blur layer
// per title bar/body would re-snapshot on every hover repaint and bleed onto sibling windows.
const windowChromeClass = computed(() => {
  const shadow = settingsStore.isDark
    ? isActive.value
      ? settingsStore.darkWindowBorder
        ? 'shadow-[0_16px_36px_rgba(0,0,0,0.48),0_4px_12px_rgba(0,0,0,0.30)]'
        : 'shadow-[0_16px_36px_rgba(0,0,0,0.48),0_4px_12px_rgba(0,0,0,0.30),0_0_0_1px_rgba(255,255,255,0.18)]'
      : 'shadow-[0_6px_16px_rgba(0,0,0,0.26),0_0_0_1px_rgba(255,255,255,0.09)]'
    : isActive.value
      ? 'shadow-[0_16px_36px_rgba(15,23,42,0.16),0_4px_12px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.07)]'
      : 'shadow-[0_6px_16px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.05)]'
  if (!settingsStore.windowBlur) {
    return `${shadow} bg-transparent`
  }

  return [
    shadow,
    'backdrop-blur-[22px] [backdrop-filter:blur(22px)_saturate(115%)]',
    settingsStore.isDark
      ? isActive.value
        ? 'bg-[var(--app-surface-window-glass,rgba(10,14,22,0.72))]'
        : 'bg-[rgba(0,0,0,0.58)]'
      : 'bg-[var(--app-surface-window-glass,rgba(242,244,247,0.8))]',
  ].join(' ')
})

function focusWindow() {
  desktopStore.focusWindow(props.window.id)
}

function maximizeWindow() {
  if (!props.window.maximizable) {
    return
  }

  desktopStore.maximizeWindow(props.window.id)
}

function minimizeWindow() {
  if (!props.window.minimizable) {
    return
  }

  desktopStore.minimizeWindow(props.window.id)
}

function closeWindow() {
  void desktopStore.requestCloseWindow(props.window.id).catch(desktopStore.reportLifecycleError)
}

const windowActions = computed(() =>
  (desktopStore.apps[props.window.appId]?.actions ?? []).filter(
    (action) => action.visible?.(props.window) ?? true,
  ),
)

function actionLabel(action: WindowAction) {
  return typeof action.label === 'function' ? action.label(props.window) : action.label
}

function isWindowControlActionTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest('[data-window-control-action]'))
}

function handleDrag(event: PointerEvent) {
  if (!isDragging.value || props.window.isMaximized) {
    return
  }

  const nextX = event.clientX - dragOffsetX
  const nextY = Math.max(0, event.clientY - dragOffsetY)
  desktopStore.updateWindowPosition(props.window.id, nextX, nextY)
}

function stopInteraction() {
  const target = captureTarget
  const pointerId = activePointerId
  activePointerId = undefined
  captureTarget = undefined
  isDragging.value = false
  isResizing.value = false
  window.removeEventListener('pointermove', moveInteraction, true)
  window.removeEventListener('pointerup', finishInteraction, true)
  window.removeEventListener('pointercancel', finishInteraction, true)
  window.removeEventListener('blur', stopInteraction)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  target?.removeEventListener('lostpointercapture', finishInteraction)
  if (pointerId !== undefined && target?.hasPointerCapture?.(pointerId)) {
    target.releasePointerCapture(pointerId)
  }
}

function handleVisibilityChange() {
  if (document.hidden) stopInteraction()
}

function finishInteraction(event: PointerEvent) {
  if (event.pointerId === activePointerId) stopInteraction()
}

function moveInteraction(event: PointerEvent) {
  if (event.pointerId !== activePointerId) return
  if (
    (event.buttons & 1) === 0 ||
    props.window.isMaximized ||
    props.window.isMinimized ||
    props.window.isClosing ||
    (isResizing.value && !props.window.resizable)
  ) {
    stopInteraction()
    return
  }
  if (isDragging.value) handleDrag(event)
  else if (isResizing.value) handleResize(event)
}

function startInteraction(event: PointerEvent) {
  if (event.button !== 0 || activePointerId !== undefined) return false
  if (!(event.currentTarget instanceof HTMLElement)) return false

  activePointerId = event.pointerId
  captureTarget = event.currentTarget
  captureTarget.addEventListener('lostpointercapture', finishInteraction)
  window.addEventListener('pointermove', moveInteraction, true)
  window.addEventListener('pointerup', finishInteraction, true)
  window.addEventListener('pointercancel', finishInteraction, true)
  window.addEventListener('blur', stopInteraction)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  captureTarget.setPointerCapture?.(event.pointerId)
  focusWindow()
  return true
}

function startDrag(event: PointerEvent) {
  if (isWindowControlActionTarget(event.target)) {
    return
  }

  if (props.window.isMaximized) {
    return
  }

  if (!startInteraction(event)) return
  isDragging.value = true
  dragOffsetX = event.clientX - props.window.x
  dragOffsetY = event.clientY - props.window.y
}

function handleResize(event: PointerEvent) {
  if (!isResizing.value || props.window.isMaximized || !props.window.resizable) {
    return
  }

  const deltaX = event.clientX - resizeStartClientX
  const deltaY = event.clientY - resizeStartClientY
  const resizesWest = resizeDirection.includes('w')
  const resizesNorth = resizeDirection.includes('n')
  const nextWidth = Math.max(
    props.window.minWidth,
    resizeStartWidth + (resizeDirection.includes('e') ? deltaX : resizesWest ? -deltaX : 0),
  )
  const nextHeight = Math.max(
    props.window.minHeight,
    resizeStartHeight + (resizeDirection.includes('s') ? deltaY : resizesNorth ? -deltaY : 0),
  )

  const nextX = resizesWest ? resizeStartX + resizeStartWidth - nextWidth : props.window.x
  const nextY = resizesNorth ? resizeStartY + resizeStartHeight - nextHeight : props.window.y
  if (resizesWest || resizesNorth) {
    desktopStore.updateWindowPosition(props.window.id, nextX, nextY)
  }
  desktopStore.updateWindowSize(props.window.id, nextWidth, nextHeight)
}

function startResize(event: PointerEvent, direction: ResizeDirection) {
  if (props.window.isMaximized || !props.window.resizable) {
    return
  }

  if (!startInteraction(event)) return
  isResizing.value = true
  resizeDirection = direction
  resizeStartX = props.window.x
  resizeStartY = props.window.y
  resizeStartWidth = props.window.width
  resizeStartHeight = props.window.height
  resizeStartClientX = event.clientX
  resizeStartClientY = event.clientY
}

onUnmounted(stopInteraction)
</script>

<template>
  <section
    :data-desktop-window-id="window.id"
    :data-window-active="isActive ? 'true' : 'false'"
    tabindex="-1"
    class="absolute flex flex-col overflow-hidden opacity-100 outline-none transition-[opacity,transform,box-shadow,border-color] duration-[240ms] ease-in-out"
    :class="[
      windowChromeClass,
      {
        'desktop-window--opening': !window.isClosing,
        'pointer-events-none opacity-0 scale-[0.94] translate-y-[12px]': window.isClosing,
        'app-radius-card rounded-[20px]': !window.isMaximized,
        'app-radius-control rounded-[8px]': !isMacWindowControls && !window.isMaximized,
        'h-auto rounded-none shadow-none': window.isMaximized,
        'invisible pointer-events-none opacity-0 scale-[0.92] translate-y-[14px]':
          window.isMinimized,
        'transition-none': (isDragging || isResizing) && !window.isClosing,
      },
    ]"
    :style="windowStyle"
    :aria-hidden="window.isMinimized"
    :data-window-blur="settingsStore.windowBlur ? 'true' : undefined"
    @pointerdown="focusWindow"
  >
    <header
      data-window-title-bar
      class="relative z-[1] flex h-[48px] touch-none select-none items-center justify-between gap-[12px] border-b border-b-solid px-[14px] transition-colors duration-[180ms]"
      :class="[
        settingsStore.isDark
          ? isActive
            ? 'border-[rgba(148,163,184,0.22)]'
            : 'border-[rgba(148,163,184,0.1)]'
          : 'border-[var(--app-border-subtle,rgba(15,23,42,0.1))]',
        settingsStore.windowBlur
          ? 'bg-transparent'
          : settingsStore.isDark
            ? isActive
              ? 'bg-[#151922]'
              : 'bg-[#080a0e]'
            : 'bg-[var(--app-surface-subtle,#e9edf2)]',
      ]"
      @pointerdown.prevent="startDrag"
      @dblclick="maximizeWindow"
    >
      <div
        v-if="isMacWindowControls"
        class="group/controls flex items-center gap-[8px]"
        @pointerdown.stop
      >
        <button
          data-window-control-action
          class="inline-flex h-[12px] w-[12px] items-center justify-center rounded-full border-0 p-0 transition-[background-color,filter,transform] duration-[180ms] ease-in-out hover:scale-[1.06] hover:brightness-[0.96] cursor-pointer"
          :class="
            isActive
              ? 'bg-[#ff5f57]'
              : settingsStore.isDark
                ? 'bg-[rgba(148,163,184,0.32)] group-hover/controls:bg-[#ff5f57]'
                : 'bg-[rgba(15,23,42,0.18)] group-hover/controls:bg-[#ff5f57]'
          "
          type="button"
          @click="closeWindow"
        />
        <button
          data-window-control-action
          class="inline-flex h-[12px] w-[12px] items-center justify-center rounded-full border-0 p-0 transition-[background-color,filter,transform] duration-[180ms] ease-in-out enabled:hover:scale-[1.06] enabled:hover:brightness-[0.96] enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
          :class="
            isActive
              ? 'bg-[#febc2e]'
              : settingsStore.isDark
                ? 'bg-[rgba(148,163,184,0.32)] enabled:group-hover/controls:bg-[#febc2e]'
                : 'bg-[rgba(15,23,42,0.18)] enabled:group-hover/controls:bg-[#febc2e]'
          "
          type="button"
          :disabled="!window.minimizable"
          :title="window.minimizable ? '最小化' : '最小化不可用'"
          :aria-label="window.minimizable ? '最小化' : '最小化不可用'"
          @click="minimizeWindow"
        />
        <button
          data-window-control-action
          class="inline-flex h-[12px] w-[12px] items-center justify-center rounded-full border-0 p-0 transition-[background-color,filter,transform] duration-[180ms] ease-in-out enabled:hover:scale-[1.06] enabled:hover:brightness-[0.96] enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
          :class="
            isActive
              ? 'bg-[#28c840]'
              : settingsStore.isDark
                ? 'bg-[rgba(148,163,184,0.32)] enabled:group-hover/controls:bg-[#28c840]'
                : 'bg-[rgba(15,23,42,0.18)] enabled:group-hover/controls:bg-[#28c840]'
          "
          type="button"
          :disabled="!window.maximizable"
          :title="window.maximizable ? (window.isMaximized ? '还原' : '最大化') : '最大化不可用'"
          :aria-label="
            window.maximizable ? (window.isMaximized ? '还原' : '最大化') : '最大化不可用'
          "
          @click="maximizeWindow"
        />
      </div>
      <div v-else class="min-w-[36px]" />

      <div
        class="pointer-events-none absolute left-1/2 flex max-w-[min(65%,calc(100%_-_140px))] min-w-0 translate-x-[-50%] items-center overflow-hidden text-ellipsis whitespace-nowrap font-600 transition-colors duration-[180ms]"
        :class="
          settingsStore.isDark
            ? isActive
              ? 'text-[#f8fafc]'
              : 'text-[rgba(148,163,184,0.68)]'
            : isActive
              ? 'text-[#0f172a]'
              : 'text-[rgba(15,23,42,0.52)]'
        "
      >
        <span class="overflow-hidden text-ellipsis">{{ window.title }}</span>
      </div>

      <div
        class="flex min-w-[36px] items-center justify-end transition-opacity duration-[180ms]"
        :class="[
          isMacWindowControls ? 'gap-[8px]' : 'gap-0 -mr-[14px]',
          isActive ? 'opacity-100' : 'opacity-60 hover:opacity-100',
        ]"
        @pointerdown.stop
      >
        <button
          v-for="action in windowActions"
          :key="action.id"
          data-window-control-action
          class="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-0 transition-[background,transform,color] duration-[180ms] ease-in-out"
          :class="
            isMacWindowControls
              ? [
                  'h-[28px] w-[28px] rounded-full hover:scale-[1.04]',
                  settingsStore.isDark
                    ? 'bg-[rgba(148,163,184,0.12)] text-[rgba(226,232,240,0.88)] hover:bg-[rgba(148,163,184,0.2)]'
                    : 'bg-[rgba(15,23,42,0.08)] text-[rgba(15,23,42,0.74)] hover:bg-[rgba(15,23,42,0.13)]',
                ]
              : [
                  'h-[48px] w-[46px] rounded-none text-[rgba(15,23,42,0.74)] hover:bg-[rgba(15,23,42,0.08)]',
                  settingsStore.isDark
                    ? 'text-[rgba(226,232,240,0.88)] hover:bg-[rgba(148,163,184,0.14)]'
                    : 'text-[rgba(15,23,42,0.74)] hover:bg-[rgba(15,23,42,0.08)]',
                ]
          "
          type="button"
          :title="actionLabel(action)"
          :aria-label="actionLabel(action)"
          @click="action.run(window)"
        >
          <component :is="action.icon(window)" v-if="action.icon" :size="16" aria-hidden="true" />
          <template v-else>{{ actionLabel(action) }}</template>
        </button>
        <template v-if="!isMacWindowControls">
          <button
            data-window-control-action
            class="desktop-window-win-control"
            :class="
              settingsStore.isDark
                ? 'text-[rgba(226,232,240,0.9)] enabled:hover:bg-[rgba(148,163,184,0.14)] disabled:text-[rgba(148,163,184,0.42)]'
                : 'text-[rgba(15,23,42,0.78)] enabled:hover:bg-[rgba(15,23,42,0.08)] disabled:text-[rgba(100,116,139,0.42)]'
            "
            type="button"
            :disabled="!window.minimizable"
            :title="window.minimizable ? '最小化' : '最小化不可用'"
            :aria-label="window.minimizable ? '最小化' : '最小化不可用'"
            @click="minimizeWindow"
          >
            <Minus :size="16" aria-hidden="true" />
          </button>
          <button
            data-window-control-action
            class="desktop-window-win-control"
            :class="
              settingsStore.isDark
                ? 'text-[rgba(226,232,240,0.9)] enabled:hover:bg-[rgba(148,163,184,0.14)] disabled:text-[rgba(148,163,184,0.42)]'
                : 'text-[rgba(15,23,42,0.78)] enabled:hover:bg-[rgba(15,23,42,0.08)] disabled:text-[rgba(100,116,139,0.42)]'
            "
            type="button"
            :disabled="!window.maximizable"
            :title="window.maximizable ? (window.isMaximized ? '还原' : '最大化') : '最大化不可用'"
            :aria-label="
              window.maximizable ? (window.isMaximized ? '还原' : '最大化') : '最大化不可用'
            "
            @click="maximizeWindow"
          >
            <Square :size="14" aria-hidden="true" />
          </button>
          <button
            data-window-control-action
            class="desktop-window-win-control"
            :class="
              settingsStore.isDark
                ? 'text-[rgba(226,232,240,0.92)] hover:bg-[#c42b1c] hover:text-white'
                : 'text-[rgba(15,23,42,0.82)] hover:bg-[#c42b1c] hover:text-white'
            "
            type="button"
            title="关闭"
            aria-label="关闭"
            @click="closeWindow"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </template>
      </div>
    </header>

    <div
      data-window-body
      class="relative z-[1] min-h-0 flex-1"
      :class="[
        settingsStore.windowBlur
          ? 'bg-transparent'
          : settingsStore.isDark
            ? 'bg-black'
            : 'bg-[var(--app-surface-window,#f2f4f7)]',
      ]"
    >
      <component
        :is="desktopStore.apps[window.appId]?.component"
        :window-id="window.id"
        v-bind="window.props"
      />
    </div>

    <template v-if="!window.isMaximized && window.resizable">
      <div
        v-for="handle in resizeHandles"
        :key="handle.direction"
        :data-window-resize-handle="handle.direction"
        class="absolute z-10 touch-none select-none"
        :class="handle.class"
        @pointerdown.prevent.stop="startResize($event, handle.direction)"
      />
    </template>
  </section>
</template>

<style scoped>
.desktop-window--opening {
  animation: desktop-window-open 260ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
}

.desktop-window-win-control {
  width: 46px;
  height: 48px;
  border: 0;
  border-radius: 0;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.desktop-window-win-control:disabled {
  cursor: not-allowed;
}

@keyframes desktop-window-open {
  from {
    opacity: 0;
    transform: scale(0.96) translateY(12px);
  }

  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}
</style>
