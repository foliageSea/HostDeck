<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronRight, FolderOpen, LoaderCircle, RefreshCw } from '@lucide/vue'
import { filesApi, type FileItem } from '@/api/files'
import type { FileSortDirection, FileSortKey } from '@/stores/file'
import { useSettingsStore } from '@/stores/settings'
import { resolve } from '@/utils/path'
import { notifyFileOpenError } from '../utils/fileError'
import FileMediaPreview from './FileMediaPreview.vue'

interface FileColumn {
  error: boolean
  files: FileItem[]
  loading: boolean
  path: string
}

const props = defineProps<{
  connectionId?: string | null
  currentPath: string
  search: string
  selectedNames: string[]
  selectionPath: string
  sortDirection: FileSortDirection
  sortKey: FileSortKey
}>()

const emit = defineEmits<{
  activateDirectory: [path: string]
  clickFile: [path: string, files: FileItem[], file: FileItem, event: MouseEvent]
  clearSelection: []
  contextBlank: [path: string, event: MouseEvent]
  contextFile: [path: string, files: FileItem[], file: FileItem, event: MouseEvent]
  openFile: [path: string, files: FileItem[], file: FileItem]
}>()

const settingsStore = useSettingsStore()
const columns = ref<FileColumn[]>([])
const scrollerRef = ref<HTMLElement | null>(null)
const loadGeneration = ref(0)
const columnWidths = ref<Record<string, number>>({})
let resizeState: { path: string; startX: number; startWidth: number } | null = null

function pathChain(path: string) {
  const segments = path.split('/').filter(Boolean)
  return ['/', ...segments.map((_, index) => `/${segments.slice(0, index + 1).join('/')}`)]
}

function compare(left: FileItem, right: FileItem) {
  if (left.isDirectory !== right.isDirectory) return left.isDirectory ? -1 : 1
  let result = 0
  if (props.sortKey === 'size') result = left.size - right.size
  else if (props.sortKey === 'modifyTime') {
    result = new Date(left.modifyTime ?? 0).getTime() - new Date(right.modifyTime ?? 0).getTime()
  } else result = left.filename.localeCompare(right.filename)
  return props.sortDirection === 'asc' ? result : -result
}

function displayFiles(column: FileColumn) {
  const keyword = column.path === props.currentPath ? props.search.trim().toLowerCase() : ''
  return [...column.files]
    .filter((file) => file.filename !== '.' && file.filename !== '..')
    .filter((file) => !keyword || file.filename.toLowerCase().includes(keyword))
    .sort(compare)
}

async function loadPath(path: string, generation: number) {
  if (!props.connectionId) return null
  try {
    return await filesApi.list(props.connectionId, path)
  } catch (error) {
    console.error(`Failed to load file column ${path}`, error)
    // 去重 key 含路径：自动展开路径链会并发加载多列，避免同一路径短时间重复弹窗
    notifyFileOpenError(path, error)
    return null
  } finally {
    if (generation !== loadGeneration.value) return
  }
}

async function rebuildColumns() {
  const generation = ++loadGeneration.value
  const paths = pathChain(props.currentPath)
  const cached = new Map(columns.value.map((column) => [column.path, column.files]))
  columns.value = paths.map((path) => ({
    error: false,
    files: cached.get(path) ?? [],
    loading: !cached.has(path),
    path,
  }))

  for (const column of columns.value) {
    if (!column.loading) continue
    const files = await loadPath(column.path, generation)
    if (generation !== loadGeneration.value) return
    column.loading = false
    column.error = files === null
    column.files = files ?? []
  }
  await scrollToEnd()
}

async function refresh() {
  const generation = ++loadGeneration.value
  for (const column of columns.value) {
    column.loading = true
    const files = await loadPath(column.path, generation)
    if (generation !== loadGeneration.value) return
    column.loading = false
    column.error = files === null
    column.files = files ?? []
  }
}

async function scrollToEnd() {
  await nextTick()
  scrollerRef.value?.scrollTo?.({ left: scrollerRef.value.scrollWidth, behavior: 'smooth' })
}

function getColumnWidth(path: string) {
  return columnWidths.value[path] ?? 260
}

function startColumnResize(path: string, event: PointerEvent) {
  event.preventDefault()
  resizeState = { path, startX: event.clientX, startWidth: getColumnWidth(path) }
  window.addEventListener('pointermove', resizeColumn)
  window.addEventListener('pointerup', stopColumnResize, { once: true })
}

function resizeColumn(event: PointerEvent) {
  if (!resizeState) return
  const width = Math.min(
    520,
    Math.max(180, resizeState.startWidth + event.clientX - resizeState.startX),
  )
  columnWidths.value = { ...columnWidths.value, [resizeState.path]: width }
}

function stopColumnResize() {
  resizeState = null
  window.removeEventListener('pointermove', resizeColumn)
}

function handleWheel(event: WheelEvent) {
  if (!event.shiftKey || !scrollerRef.value) return
  event.preventDefault()
  scrollerRef.value.scrollLeft += event.deltaY
}

function isSelected(column: FileColumn, file: FileItem) {
  return column.path === props.selectionPath && props.selectedNames.includes(file.filename)
}

function isActiveDirectory(column: FileColumn, file: FileItem) {
  return file.isDirectory && resolve(column.path, file.filename) === props.currentPath
}

function isExpanded(column: FileColumn, file: FileItem) {
  if (!file.isDirectory) return false
  const filePath = resolve(column.path, file.filename)
  return props.currentPath.startsWith(`${filePath}/`)
}

function handleClick(column: FileColumn, file: FileItem, event: MouseEvent) {
  emit('clickFile', column.path, column.files, file, event)
  if (file.isDirectory && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    emit('activateDirectory', resolve(column.path, file.filename))
  }
}

function handleBlankContext(column: FileColumn, event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('[data-file-name]')) return
  event.preventDefault()
  emit('contextBlank', column.path, event)
}

defineExpose({ refresh })

watch(() => [props.connectionId, props.currentPath], rebuildColumns)
onMounted(rebuildColumns)
onBeforeUnmount(stopColumnResize)
</script>

<template>
  <div
    ref="scrollerRef"
    data-testid="file-column-browser"
    class="file-column-scroller min-h-0 flex-1 overflow-x-scroll overflow-y-hidden"
    :class="
      settingsStore.isDark
        ? 'app-scrollbar app-scrollbar-dark bg-transparent'
        : 'app-scrollbar app-scrollbar-light bg-transparent'
    "
    @wheel="handleWheel"
  >
    <div class="flex h-full min-w-max">
      <section
        v-for="column in columns"
        :key="column.path"
        class="relative flex h-full flex-none flex-col border-r"
        :class="
          settingsStore.isDark
            ? 'border-[rgba(255,255,255,0.07)]'
            : 'border-[rgba(15,23,42,0.07)]'
        "
        :style="{ width: `${getColumnWidth(column.path)}px` }"
        @click.self="emit('clearSelection')"
        @contextmenu="handleBlankContext(column, $event)"
      >
        <header
          class="flex h-[32px] flex-none items-center gap-[6px] border-b px-[10px] text-[11.5px] font-600"
          :class="
            settingsStore.isDark
              ? 'border-[rgba(255,255,255,0.07)] bg-[rgba(255,255,255,0.02)] text-[rgba(203,213,225,0.88)]'
              : 'border-[rgba(15,23,42,0.08)] bg-[#e9edf2]/90 text-[#475569]'
          "
        >
          <FolderOpen :size="14" class="shrink-0 opacity-75" />
          <span class="min-w-0 flex-1 truncate-line">{{
            column.path === '/' ? '根目录' : column.path.split('/').at(-1)
          }}</span>
          <span
            class="rounded-full px-[6px] py-[1px] text-[10.5px] font-500 tabular-nums"
            :class="
              settingsStore.isDark
                ? 'bg-[rgba(255,255,255,0.06)] text-[rgba(148,163,184,0.9)]'
                : 'bg-[rgba(15,23,42,0.06)] text-[#64748b]'
            "
            >{{ displayFiles(column).length }}</span
          >
        </header>

        <div
          class="file-column-list app-scrollbar min-h-0 flex-1 overflow-y-auto p-[6px]"
          :class="settingsStore.isDark ? 'app-scrollbar-dark' : 'app-scrollbar-light'"
          @click.self="emit('clearSelection')"
        >
          <div v-if="column.loading" class="flex h-full items-center justify-center">
            <LoaderCircle class="animate-spin opacity-60" :size="20" />
          </div>
          <button
            v-else-if="column.error"
            type="button"
            class="flex h-full w-full flex-col items-center justify-center gap-[8px] text-[12px] opacity-70"
            @click="refresh"
          >
            <RefreshCw :size="18" />加载失败，点击重试
          </button>
          <div
            v-else-if="displayFiles(column).length === 0"
            class="flex h-full items-center justify-center px-[20px] text-center text-[12px] opacity-55"
          >
            {{ column.path === currentPath && search ? '没有匹配项' : '空目录' }}
          </div>
          <button
            v-for="file in displayFiles(column)"
            v-else
            :key="file.filename"
            :aria-current="isActiveDirectory(column, file) ? 'page' : undefined"
            :aria-selected="isSelected(column, file)"
            :data-file-name="file.filename"
            type="button"
            class="relative mb-[2px] grid h-[34px] w-full cursor-pointer grid-cols-[38px_minmax(0,1fr)_16px] items-center gap-[4px] rounded-[6px] border px-[4px] text-left text-[12.5px] outline-none transition-[background-color,border-color,color] duration-[120ms]"
            :class="[
              isSelected(column, file) && !file.isDirectory
                ? [
                    'file-column-item-selected file-column-item-file-selected font-500',
                    settingsStore.isDark ? 'files-col-selected-dark' : 'files-col-selected-light',
                  ]
                : (isSelected(column, file) && file.isDirectory) || isActiveDirectory(column, file)
                  ? [
                      'file-column-item-selected file-column-item-directory-selected font-500',
                      settingsStore.isDark ? 'files-col-selected-dark' : 'files-col-selected-light',
                    ]
                  : isExpanded(column, file)
                    ? settingsStore.isDark
                      ? 'border-transparent bg-[rgba(255,255,255,0.06)] text-[#f1f5f9]'
                      : 'border-transparent bg-[rgba(15,23,42,0.055)] text-[#0f172a]'
                    : settingsStore.isDark
                      ? 'border-transparent bg-transparent text-[#e2e8f0] hover:bg-[rgba(255,255,255,0.055)]'
                      : 'border-transparent bg-transparent text-[#1e293b] hover:bg-[rgba(15,23,42,0.04)]',
            ]"
            @click="handleClick(column, file, $event)"
            @contextmenu.prevent="emit('contextFile', column.path, column.files, file, $event)"
            @dblclick="emit('openFile', column.path, column.files, file)"
          >
            <span
              v-if="isSelected(column, file) || isActiveDirectory(column, file)"
              class="pointer-events-none absolute left-[2px] top-1/2 h-[15px] w-[3px] -translate-y-1/2 rounded-full bg-[var(--app-primary-color)]"
            />
            <FileMediaPreview
              :connection-id="connectionId"
              :current-path="column.path"
              :file="file"
              variant="list"
            />
            <span class="truncate-line">{{ file.filename }}</span>
            <ChevronRight
              v-if="file.isDirectory"
              :size="14"
              class="shrink-0"
              :class="
                isActiveDirectory(column, file) || isExpanded(column, file)
                  ? 'text-[var(--app-primary-color)] opacity-90'
                  : 'opacity-45'
              "
            />
          </button>
        </div>
        <div
          class="group absolute inset-y-0 right-[-4px] z-10 w-[8px] touch-none cursor-col-resize"
          aria-label="调整分栏宽度"
          role="separator"
          @pointerdown="startColumnResize(column.path, $event)"
        >
          <div
            class="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full opacity-0 transition-opacity group-hover:opacity-100"
            :class="settingsStore.isDark ? 'bg-[rgba(96,165,250,0.65)]' : 'bg-[var(--app-primary-color)]/60'"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.files-col-selected-light {
  border-color: color-mix(in srgb, var(--app-primary-color) 26%, transparent);
  background-color: color-mix(in srgb, var(--app-primary-color) 10%, #f2f4f7);
  color: #111827;
}

.files-col-selected-dark {
  border-color: rgba(255, 255, 255, 0.1);
  background-color: rgba(255, 255, 255, 0.095);
  color: #ffffff;
}
.file-column-scroller::-webkit-scrollbar {
  height: 8px;
}

.file-column-scroller::-webkit-scrollbar-thumb {
  background-color: transparent;
}

.file-column-scroller:hover::-webkit-scrollbar-thumb,
.file-column-scroller:focus-within::-webkit-scrollbar-thumb {
  background-color: var(--app-scrollbar-thumb);
}

.file-column-list::-webkit-scrollbar {
  width: 8px;
}

.file-column-list::-webkit-scrollbar-thumb {
  background-color: transparent;
}

.file-column-list:hover::-webkit-scrollbar-thumb,
.file-column-list:focus-within::-webkit-scrollbar-thumb {
  background-color: var(--app-scrollbar-thumb);
}
</style>
