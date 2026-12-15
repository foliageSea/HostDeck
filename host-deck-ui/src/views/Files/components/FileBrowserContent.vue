<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { CaretDown, CaretUp } from '@vicons/carbon'
import type { FileItem } from '@/api/files'
import type { FileSortDirection, FileSortKey, FileViewMode } from '@/stores/file'
import { useSettingsStore } from '@/stores/settings'
import FileMediaPreview from './FileMediaPreview.vue'

const settingsStore = useSettingsStore()

const props = withDefaults(
  defineProps<{
    files: FileItem[]
    connectionId?: string | null
    currentPath?: string
    emptyDescription?: string
    loading: boolean
    selectedNames: string[]
    showHeader?: boolean
    sortDirection?: FileSortDirection
    sortKey?: FileSortKey
    viewMode: FileViewMode
    formatFileSize: (size: number) => string
    formatModifyTime: (value?: string) => string
  }>(),
  {
    showHeader: false,
  },
)

const emit = defineEmits<{
  clickFile: [file: FileItem, event: MouseEvent]
  contextBlank: [event: MouseEvent]
  contextFile: [file: FileItem, event: MouseEvent]
  openFile: [file: FileItem]
  selectNames: [names: string[]]
  sortColumn: [key: FileSortKey]
}>()

interface SelectionState {
  active: boolean
  append: boolean
  baseNames: string[]
  pointerId: number
  startX: number
  startY: number
  currentX: number
  currentY: number
}

const contentRef = ref<HTMLElement | null>(null)
const selectionState = ref<SelectionState | null>(null)

const allSelected = computed(
  () => props.files.length > 0 && props.selectedNames.length === props.files.length,
)
const partiallySelected = computed(
  () => props.selectedNames.length > 0 && props.selectedNames.length < props.files.length,
)

const selectionBoxStyle = computed(() => {
  const state = selectionState.value
  const content = contentRef.value
  if (!state?.active || !content) {
    return {}
  }

  const contentRect = content.getBoundingClientRect()
  const left = Math.min(state.startX, state.currentX) - contentRect.left + content.scrollLeft
  const top = Math.min(state.startY, state.currentY) - contentRect.top + content.scrollTop
  const width = Math.abs(state.currentX - state.startX)
  const height = Math.abs(state.currentY - state.startY)

  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  }
})

function isInteractiveTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest('[data-file-name], .file-list-header, button, input, .n-checkbox'))
  )
}

function isRectIntersecting(left: DOMRect, right: DOMRect) {
  return (
    left.left < right.right &&
    left.right > right.left &&
    left.top < right.bottom &&
    left.bottom > right.top
  )
}

function getNamesInsideSelection(state: SelectionState) {
  const content = contentRef.value
  if (!content) {
    return []
  }

  const selectionRect = new DOMRect(
    Math.min(state.startX, state.currentX),
    Math.min(state.startY, state.currentY),
    Math.abs(state.currentX - state.startX),
    Math.abs(state.currentY - state.startY),
  )

  const nextNames: string[] = []
  content.querySelectorAll<HTMLElement>('[data-file-name]').forEach((element) => {
    if (isRectIntersecting(selectionRect, element.getBoundingClientRect())) {
      const fileName = element.dataset.fileName
      if (fileName) {
        nextNames.push(fileName)
      }
    }
  })

  return nextNames
}

function emitSelection(state: SelectionState) {
  const selectedNames = getNamesInsideSelection(state)
  if (!state.append) {
    emit('selectNames', selectedNames)
    return
  }

  emit('selectNames', Array.from(new Set([...state.baseNames, ...selectedNames])))
}

function handlePointerDown(event: PointerEvent) {
  if (event.button !== 0 || props.loading || isInteractiveTarget(event.target)) {
    return
  }

  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) {
    return
  }

  target.setPointerCapture(event.pointerId)
  selectionState.value = {
    active: false,
    append: event.ctrlKey || event.metaKey,
    baseNames: [...props.selectedNames],
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    currentX: event.clientX,
    currentY: event.clientY,
  }
}

function handlePointerMove(event: PointerEvent) {
  const state = selectionState.value
  if (!state || state.pointerId !== event.pointerId) {
    return
  }

  state.currentX = event.clientX
  state.currentY = event.clientY

  if (
    !state.active &&
    Math.hypot(state.currentX - state.startX, state.currentY - state.startY) >= 4
  ) {
    state.active = true
  }

  if (state.active) {
    emitSelection(state)
  }
}

function finishSelection(event: PointerEvent) {
  const state = selectionState.value
  if (!state || state.pointerId !== event.pointerId) {
    return
  }

  if (
    event.currentTarget instanceof HTMLElement &&
    event.currentTarget.hasPointerCapture(event.pointerId)
  ) {
    event.currentTarget.releasePointerCapture(event.pointerId)
  }

  if (!state.active && !state.append) {
    emit('selectNames', [])
  }

  selectionState.value = null
}

function handleFileContextMenu(file: FileItem, event: MouseEvent) {
  event.preventDefault()
  emit('contextFile', file, event)
}

function handleBlankContextMenu(event: MouseEvent) {
  if (isInteractiveTarget(event.target)) {
    return
  }

  event.preventDefault()
  emit('contextBlank', event)
}

function toggleSelectAll(checked: boolean) {
  emit('selectNames', checked ? props.files.map((file) => file.filename) : [])
}

function toggleFileCheckbox(file: FileItem) {
  const isSelected = props.selectedNames.includes(file.filename)
  const next = isSelected
    ? props.selectedNames.filter((name) => name !== file.filename)
    : [...props.selectedNames, file.filename]
  emit('selectNames', next)
}

onBeforeUnmount(() => {
  selectionState.value = null
})
</script>

<template>
  <div
    ref="contentRef"
    class="files-content relative min-h-0 flex-1 overflow-auto"
    :class="[
      viewMode === 'grid' ? 'p-[12px]' : 'px-[8px] pb-[8px]',
      settingsStore.isDark
        ? 'app-scrollbar app-scrollbar-dark'
        : 'app-scrollbar app-scrollbar-light files-content-light',
      { 'select-none': selectionState?.active },
    ]"
    @contextmenu="handleBlankContextMenu"
    @pointercancel="finishSelection"
    @pointerdown="handlePointerDown"
    @pointermove="handlePointerMove"
    @pointerup="finishSelection"
  >
    <div v-if="loading" class="flex h-full min-h-[260px] items-center justify-center">
      <NSpin size="large" />
    </div>

    <template v-else>
      <NEmpty
        v-if="files.length === 0"
        :description="emptyDescription ?? '当前目录没有文件'"
        class="flex h-full min-h-[260px] items-center justify-center"
      />

      <!-- 网格视图：参考 files.community 的 Fluent 2 现代图块网格 -->
      <div
        v-else-if="viewMode === 'grid'"
        class="grid grid-cols-[repeat(auto-fill,minmax(116px,1fr))] gap-[6px]"
      >
        <div
          v-for="file in files"
          :key="file.filename"
          :data-file-name="file.filename"
          type="button"
          class="files-grid-card group relative flex min-h-[118px] cursor-pointer select-none flex-col items-center justify-start gap-[6px] rounded-[8px] border px-[8px] pb-[10px] pt-[12px] text-center text-inherit transition-[background-color,border-color,box-shadow] duration-[130ms] ease-out"
          :class="[
            selectedNames.includes(file.filename)
              ? settingsStore.isDark
                ? 'files-item-selected-dark'
                : 'files-item-selected-light'
              : settingsStore.isDark
                ? 'border-transparent bg-transparent text-[#e2e8f0] hover:border-[rgba(255,255,255,0.08)] hover:bg-[rgba(255,255,255,0.055)]'
                : 'border-transparent bg-transparent text-[#1e293b] hover:border-[rgba(15,23,42,0.07)] hover:bg-[rgba(15,23,42,0.04)]',
          ]"
          :title="file.filename"
          @click="emit('clickFile', file, $event)"
          @contextmenu="handleFileContextMenu(file, $event)"
          @dblclick="emit('openFile', file)"
        >
          <div
            v-if="showHeader"
            class="absolute left-[6px] top-[6px] z-1 transition-opacity"
            :class="
              selectedNames.includes(file.filename)
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100'
            "
            @click.stop
          >
            <NCheckbox
              size="small"
              :checked="selectedNames.includes(file.filename)"
              :aria-label="`选择 ${file.filename}`"
              @update:checked="toggleFileCheckbox(file)"
            />
          </div>

          <FileMediaPreview
            :connection-id="connectionId"
            :current-path="currentPath"
            :file="file"
            variant="grid"
          />
          <div class="grid-item-name max-w-full break-all text-[12px] leading-[1.35]">
            {{ file.filename }}
          </div>
        </div>
      </div>

      <!-- 列表视图：参考 files.community 的 Details 视图（同源表头 + 紧凑扁平行 + 左侧指示条） -->
      <div v-else class="flex flex-col">
        <div
          v-if="showHeader"
          class="file-list-header sticky top-0 z-2 mb-[4px] grid grid-cols-[28px_minmax(0,1fr)_104px_156px] items-center gap-[10px] border-b px-[10px] py-[6px] text-[11.5px] font-500 backdrop-blur-[8px]"
          :class="
            settingsStore.isDark
              ? 'border-[rgba(255,255,255,0.08)] bg-[rgba(28,33,44,0.92)] text-[rgba(148,163,184,0.92)]'
              : 'border-[rgba(15,23,42,0.08)] bg-[rgba(233,237,242,0.96)] text-[#526071]'
          "
        >
          <div class="flex items-center justify-center">
            <NCheckbox
              size="small"
              :checked="allSelected"
              :indeterminate="partiallySelected"
              aria-label="全选"
              @update:checked="toggleSelectAll"
            />
          </div>

          <button
            type="button"
            class="btn-reset flex h-[22px] items-center gap-[4px] rounded-[5px] px-[4px] text-left transition-colors"
            :class="[
              sortKey === 'name'
                ? settingsStore.isDark
                  ? 'font-600 text-[#f1f5f9]'
                  : 'font-600 text-[#0f172a]'
                : settingsStore.isDark
                  ? 'hover:bg-[rgba(255,255,255,0.05)] hover:text-[#e2e8f0]'
                  : 'hover:bg-[rgba(15,23,42,0.04)] hover:text-[#0f172a]',
            ]"
            @click="emit('sortColumn', 'name')"
          >
            <span>名称</span>
            <NIcon v-if="sortKey === 'name'" :size="12">
              <CaretUp v-if="sortDirection === 'asc'" />
              <CaretDown v-else />
            </NIcon>
          </button>

          <button
            type="button"
            class="file-row-size btn-reset flex h-[22px] items-center gap-[4px] border-l px-[8px] text-left transition-colors"
            :class="[
              settingsStore.isDark ? 'border-[rgba(255,255,255,0.07)]' : 'border-[rgba(15,23,42,0.07)]',
              sortKey === 'size'
                ? settingsStore.isDark
                  ? 'font-600 text-[#f1f5f9]'
                  : 'font-600 text-[#0f172a]'
                : settingsStore.isDark
                  ? 'hover:bg-[rgba(255,255,255,0.05)] hover:text-[#e2e8f0]'
                  : 'hover:bg-[rgba(15,23,42,0.04)] hover:text-[#0f172a]',
            ]"
            @click="emit('sortColumn', 'size')"
          >
            <span>大小</span>
            <NIcon v-if="sortKey === 'size'" :size="12">
              <CaretUp v-if="sortDirection === 'asc'" />
              <CaretDown v-else />
            </NIcon>
          </button>

          <button
            type="button"
            class="file-row-time btn-reset flex h-[22px] items-center gap-[4px] border-l px-[8px] text-left transition-colors"
            :class="[
              settingsStore.isDark ? 'border-[rgba(255,255,255,0.07)]' : 'border-[rgba(15,23,42,0.07)]',
              sortKey === 'modifyTime'
                ? settingsStore.isDark
                  ? 'font-600 text-[#f1f5f9]'
                  : 'font-600 text-[#0f172a]'
                : settingsStore.isDark
                  ? 'hover:bg-[rgba(255,255,255,0.05)] hover:text-[#e2e8f0]'
                  : 'hover:bg-[rgba(15,23,42,0.04)] hover:text-[#0f172a]',
            ]"
            @click="emit('sortColumn', 'modifyTime')"
          >
            <span>修改时间</span>
            <NIcon v-if="sortKey === 'modifyTime'" :size="12">
              <CaretUp v-if="sortDirection === 'asc'" />
              <CaretDown v-else />
            </NIcon>
          </button>
        </div>

        <div class="flex flex-col gap-[2px]" :class="showHeader ? '' : 'pt-[4px]'">
          <div
            v-for="file in files"
            :key="file.filename"
            :data-file-name="file.filename"
            type="button"
            class="file-row group relative grid cursor-pointer select-none items-center gap-[10px] rounded-[6px] border px-[10px] py-[4px] text-left text-inherit transition-[background-color,border-color] duration-[120ms]"
            :class="[
              showHeader
                ? 'grid-cols-[28px_minmax(0,1fr)_104px_156px]'
                : 'grid-cols-[minmax(0,1fr)_104px_156px]',
              selectedNames.includes(file.filename)
                ? settingsStore.isDark
                  ? 'files-item-selected-dark'
                  : 'files-item-selected-light'
                : settingsStore.isDark
                  ? 'border-transparent bg-transparent text-[#e2e8f0] hover:bg-[rgba(255,255,255,0.055)]'
                  : 'border-transparent bg-transparent text-[#1e293b] hover:bg-[rgba(15,23,42,0.04)]',
            ]"
            @click="emit('clickFile', file, $event)"
            @contextmenu="handleFileContextMenu(file, $event)"
            @dblclick="emit('openFile', file)"
          >
            <!-- 左侧主题色选中竖条指示器 -->
            <span
              v-if="selectedNames.includes(file.filename)"
              class="pointer-events-none absolute left-[2px] top-1/2 h-[16px] w-[3px] -translate-y-1/2 rounded-full bg-[var(--app-primary-color)]"
            />

            <div
              v-if="showHeader"
              class="flex items-center justify-center transition-opacity"
              :class="
                selectedNames.includes(file.filename)
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100'
              "
              @click.stop
            >
              <NCheckbox
                size="small"
                :checked="selectedNames.includes(file.filename)"
                :aria-label="`选择 ${file.filename}`"
                @update:checked="toggleFileCheckbox(file)"
              />
            </div>

            <div class="flex min-w-0 items-center gap-[8px]">
              <FileMediaPreview
                :connection-id="connectionId"
                :current-path="currentPath"
                :file="file"
                variant="list"
              />
              <span class="truncate-line text-[12.5px]">{{ file.filename }}</span>
            </div>

            <span
              class="file-row-size pl-[8px] text-[12px] tabular-nums"
              :class="settingsStore.isDark ? 'text-[rgba(148,163,184,0.85)]' : 'text-[#64748b]'"
              >{{ file.isDirectory ? '-' : formatFileSize(file.size) }}</span
            >

            <span
              class="file-row-time pl-[8px] text-[12px] tabular-nums"
              :class="settingsStore.isDark ? 'text-[rgba(148,163,184,0.85)]' : 'text-[#64748b]'"
              >{{ formatModifyTime(file.modifyTime) }}</span
            >
          </div>
        </div>
      </div>
    </template>

    <div
      v-if="selectionState?.active"
      class="app-radius-control pointer-events-none absolute z-5 rounded-[8px] border border-[var(--app-primary-border-strong)] bg-[var(--app-primary-soft)] shadow-[inset_0_0_0_1px_var(--app-primary-soft)]"
      :style="selectionBoxStyle"
    />
  </div>
</template>

<style scoped>
.files-item-selected-light {
  border-color: color-mix(in srgb, var(--app-primary-color) 26%, transparent);
  background-color: color-mix(in srgb, var(--app-primary-color) 10%, #f2f4f7);
  color: #111827;
}

.files-item-selected-dark {
  border-color: rgba(255, 255, 255, 0.1);
  background-color: rgba(255, 255, 255, 0.095);
  color: #ffffff;
}

.grid-item-name {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 860px) {
  .file-list-header,
  .file-row {
    grid-template-columns: 28px minmax(0, 1fr);
  }

  .file-row-size,
  .file-row-time {
    display: none;
  }
}
</style>
