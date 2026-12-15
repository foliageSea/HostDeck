<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { LocateFixed } from '@lucide/vue'
import {
  ChevronDown,
  ChevronRight,
  Close,
  Folder,
  Home,
  Pin,
} from '@vicons/carbon'
import { TextCollapse24Regular } from '@vicons/fluent'
import { useSettingsStore } from '@/stores/settings'
import { basename } from '@/utils/path'
import FileDirectoryTree from './FileDirectoryTree.vue'
import { directoryTreeIconUrl } from './fileIcons'

const props = defineProps<{
  connectionId?: string | null
  currentPath: string
  favoritePaths: string[]
  homePath?: string
  visible: boolean
  width: number
}>()

const emit = defineEmits<{
  navigate: [path: string]
  remove: [path: string]
  toggleVisibility: []
  'update:width': [width: number]
}>()

const MIN_WIDTH = 200
const MAX_WIDTH = 480
const settingsStore = useSettingsStore()
const favoritesExpanded = ref(true)
const treeExpanded = ref(true)
const directoryTreeRef = ref<InstanceType<typeof FileDirectoryTree> | null>(null)
const isResizing = ref(false)
let resizeStartClientX = 0
let resizeStartWidth = 0
let previousBodyCursor = ''
let previousBodyUserSelect = ''

const canCollapseDirectoryTree = computed(() =>
  Boolean(directoryTreeRef.value?.canCollapseToFirstLevel),
)

const normalizedWidth = computed(() => {
  const width = Number.isFinite(props.width) ? props.width : 236
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))
})

const quickEntries = computed(() => {
  const items: Array<{ key: string; label: string; path: string; isHome?: boolean }> = []
  const normalizedHome = props.homePath?.trim()
  if (normalizedHome && normalizedHome !== '/') {
    items.push({ key: 'home', label: '主目录', path: normalizedHome, isHome: true })
  }
  items.push({ key: 'root', label: '根目录', path: '/' })
  return items
})

function formatFavoritePath(path: string) {
  return basename(path) || '根目录'
}

function handleResize(event: PointerEvent) {
  if (!isResizing.value) {
    return
  }

  const width = resizeStartWidth + event.clientX - resizeStartClientX
  emit('update:width', Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width))))
}

function stopResize() {
  if (!isResizing.value) {
    return
  }

  isResizing.value = false
  window.removeEventListener('pointermove', handleResize)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
  document.body.style.cursor = previousBodyCursor
  document.body.style.userSelect = previousBodyUserSelect
}

function startResize(event: PointerEvent) {
  if (!props.visible || event.button !== 0) {
    return
  }

  event.preventDefault()
  event.stopPropagation()
  isResizing.value = true
  resizeStartClientX = event.clientX
  resizeStartWidth = normalizedWidth.value
  previousBodyCursor = document.body.style.cursor
  previousBodyUserSelect = document.body.style.userSelect
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', handleResize)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}

onBeforeUnmount(stopResize)
</script>

<template>
  <div
    class="files-sidebar-shell relative hidden min-h-0 shrink-0 md:flex"
    :class="[
      visible ? 'border-r' : '',
      settingsStore.isDark
        ? 'border-[rgba(255,255,255,0.08)] bg-[rgba(18,22,30,0.58)]'
        : 'border-[rgba(15,23,42,0.08)] bg-[#f4f6f9]/82',
      isResizing ? '' : 'transition-[width] duration-[200ms] ease-out',
    ]"
    :style="{ width: visible ? `${normalizedWidth}px` : '0px' }"
  >
    <aside
      class="absolute inset-y-0 left-0 flex min-w-0 flex-col overflow-hidden transition-[opacity,transform] duration-[200ms] ease-out"
      :class="
        visible ? 'translate-x-0 opacity-100' : 'pointer-events-none -translate-x-[14px] opacity-0'
      "
      :style="{ width: `${normalizedWidth}px` }"
    >
      <!-- 顶部快捷入口 -->
      <div class="flex shrink-0 flex-col gap-[2px] px-[8px] pb-[6px] pt-[10px]">
        <button
          v-for="entry in quickEntries"
          :key="entry.key"
          type="button"
          class="sidebar-nav-item btn-reset relative flex h-[32px] w-full items-center gap-[9px] rounded-[7px] px-[10px] text-left text-[12.5px] transition-colors"
          :class="[
            currentPath === entry.path
              ? settingsStore.isDark
                ? 'bg-[rgba(255,255,255,0.09)] font-600 text-white'
                : 'bg-[rgba(15,23,42,0.065)] font-600 text-[#111827]'
              : settingsStore.isDark
                ? 'text-[rgba(226,232,240,0.88)] hover:bg-[rgba(255,255,255,0.055)]'
                : 'text-[#334155] hover:bg-[rgba(15,23,42,0.04)]',
          ]"
          :title="entry.path"
          @click="emit('navigate', entry.path)"
        >
          <span
            v-if="currentPath === entry.path"
            class="absolute left-[2px] top-1/2 h-[14px] w-[3px] -translate-y-1/2 rounded-full bg-[var(--app-primary-color)]"
          />
          <NIcon
            :size="15"
            class="shrink-0"
            :class="entry.isHome ? 'text-amber-400' : 'text-sky-400'"
          >
            <Home v-if="entry.isHome" />
            <Folder v-else />
          </NIcon>
          <span class="truncate-line min-w-0 flex-1">{{ entry.label }}</span>
        </button>
      </div>

      <!-- 收藏分组 (Pinned) -->
      <div class="shrink-0 px-[8px] py-[4px]">
        <button
          type="button"
          class="btn-reset flex h-[28px] w-full items-center gap-[6px] rounded-[6px] px-[6px] text-left text-[11.5px] font-600 transition-colors"
          :class="
            settingsStore.isDark
              ? 'text-[rgba(148,163,184,0.92)] hover:bg-[rgba(255,255,255,0.045)] hover:text-[rgba(226,232,240,0.95)]'
              : 'text-[rgba(100,116,139,0.94)] hover:bg-[rgba(15,23,42,0.045)] hover:text-[#0f172a]'
          "
          @click="favoritesExpanded = !favoritesExpanded"
        >
          <NIcon :size="12" class="shrink-0 opacity-75">
            <ChevronDown v-if="favoritesExpanded" />
            <ChevronRight v-else />
          </NIcon>
          <NIcon :size="13" class="shrink-0 text-amber-400">
            <Pin />
          </NIcon>
          <span class="flex-1 truncate-line">收藏</span>
          <span
            v-if="favoritePaths.length > 0"
            class="text-[11px] font-500 opacity-65"
          >
            {{ favoritePaths.length }}
          </span>
        </button>

        <div v-if="favoritesExpanded" class="mt-[2px] flex flex-col gap-[1px]">
          <div
            v-if="favoritePaths.length === 0"
            class="px-[24px] py-[6px] text-[11.5px] opacity-50"
          >
            暂无收藏目录
          </div>
          <div
            v-for="path in favoritePaths"
            :key="path"
            class="group relative flex h-[30px] items-center gap-[6px] rounded-[7px] pl-[18px] pr-[6px] transition-colors"
            :class="[
              currentPath === path
                ? settingsStore.isDark
                  ? 'bg-[rgba(255,255,255,0.09)] font-600 text-white'
                  : 'bg-[rgba(15,23,42,0.065)] font-600 text-[#111827]'
                : settingsStore.isDark
                  ? 'text-[rgba(226,232,240,0.88)] hover:bg-[rgba(255,255,255,0.055)]'
                  : 'text-[#334155] hover:bg-[rgba(15,23,42,0.04)]',
            ]"
          >
            <span
              v-if="currentPath === path"
              class="absolute left-[2px] top-1/2 h-[14px] w-[3px] -translate-y-1/2 rounded-full bg-[var(--app-primary-color)]"
            />
            <button
              type="button"
              class="btn-reset flex min-w-0 flex-1 items-center gap-[8px] text-left text-[12.5px]"
              :title="path"
              @click="emit('navigate', path)"
            >
              <img
                :src="directoryTreeIconUrl"
                alt=""
                aria-hidden="true"
                draggable="false"
                width="15"
                height="15"
                class="shrink-0"
              />
              <span class="truncate-line min-w-0 flex-1">{{ formatFavoritePath(path) }}</span>
            </button>
            <NButton
              quaternary
              size="tiny"
              class="!h-[20px] !w-[20px] !px-0 opacity-0 transition-opacity group-hover:opacity-80 hover:!opacity-100"
              aria-label="移除收藏"
              @click.stop="emit('remove', path)"
            >
              <template #icon>
                <NIcon :size="12"><Close /></NIcon>
              </template>
            </NButton>
          </div>
        </div>
      </div>

      <!-- 分隔线 -->
      <div
        class="mx-[12px] my-[4px] h-[1px] shrink-0"
        :class="settingsStore.isDark ? 'bg-[rgba(255,255,255,0.07)]' : 'bg-[rgba(15,23,42,0.07)]'"
      />

      <!-- 目录树分组 (Filesystem) -->
      <div class="flex min-h-0 flex-1 flex-col px-[8px] pb-[8px] pt-[2px]">
        <div class="flex h-[28px] shrink-0 items-center gap-[4px]">
          <button
            type="button"
            class="btn-reset flex h-full min-w-0 flex-1 items-center gap-[6px] rounded-[6px] px-[6px] text-left text-[11.5px] font-600 transition-colors"
            :class="
              settingsStore.isDark
                ? 'text-[rgba(148,163,184,0.92)] hover:bg-[rgba(255,255,255,0.045)] hover:text-[rgba(226,232,240,0.95)]'
                : 'text-[rgba(100,116,139,0.94)] hover:bg-[rgba(15,23,42,0.045)] hover:text-[#0f172a]'
            "
            @click="treeExpanded = !treeExpanded"
          >
            <NIcon :size="12" class="shrink-0 opacity-75">
              <ChevronDown v-if="treeExpanded" />
              <ChevronRight v-else />
            </NIcon>
            <NIcon :size="13" class="shrink-0 text-sky-400">
              <Folder />
            </NIcon>
            <span class="min-w-0 flex-1 truncate-line">目录树</span>
          </button>

          <div v-if="treeExpanded" class="flex shrink-0 items-center gap-[2px] pr-[2px]">
            <NTooltip>
              <template #trigger>
                <NButton
                  quaternary
                  size="tiny"
                  aria-label="定位到当前目录"
                  :disabled="!connectionId"
                  @click="directoryTreeRef?.locateCurrentPath()"
                >
                  <template #icon>
                    <NIcon>
                      <LocateFixed />
                    </NIcon>
                  </template>
                </NButton>
              </template>
              定位到当前目录
            </NTooltip>
            <NTooltip>
              <template #trigger>
                <NButton
                  quaternary
                  size="tiny"
                  aria-label="收起一级目录以下的目录"
                  :disabled="!canCollapseDirectoryTree"
                  @click="directoryTreeRef?.collapseToFirstLevel()"
                >
                  <template #icon>
                    <NIcon>
                      <TextCollapse24Regular />
                    </NIcon>
                  </template>
                </NButton>
              </template>
              收起一级目录以下的目录
            </NTooltip>
          </div>
        </div>

        <div v-if="treeExpanded" class="mt-[2px] min-h-0 flex-1">
          <FileDirectoryTree
            ref="directoryTreeRef"
            :connection-id="connectionId"
            :current-path="currentPath"
            @navigate="emit('navigate', $event)"
          />
        </div>
      </div>
    </aside>

    <!-- 拖拽调整宽度分隔条 -->
    <div
      v-if="visible"
      role="separator"
      aria-label="调整目录侧栏宽度"
      aria-orientation="vertical"
      :aria-valuemin="MIN_WIDTH"
      :aria-valuemax="MAX_WIDTH"
      :aria-valuenow="normalizedWidth"
      class="group absolute inset-y-0 right-[-4px] z-3 w-[8px] cursor-col-resize touch-none"
      @pointerdown="startResize"
    >
      <div
        class="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full opacity-0 transition-opacity"
        :class="[
          settingsStore.isDark ? 'bg-[rgba(96,165,250,0.72)]' : 'bg-[rgba(37,99,235,0.58)]',
          isResizing ? 'opacity-100' : 'group-hover:opacity-100',
        ]"
      />
    </div>
  </div>
</template>
