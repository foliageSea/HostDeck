<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AddOutline,
  CodeSlashOutline,
  CopyOutline,
  FolderOpenOutline,
  LogoDocker,
  RefreshOutline,
  SearchOutline,
  SparklesOutline,
  TrashOutline,
} from '@vicons/ionicons5'
import {
  dockerApi,
  type DockerCreateContainerPayload,
  type DockerImage,
  type DockerVolume,
} from '@/api/docker'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useSettingsStore } from '@/stores/settings'
import { useSshStore } from '@/stores/ssh'
import { FilePickerDialog, type FilePickerConfirmPayload } from '@/views/Files/components'
import {
  buildCreateContainerPayload,
  buildDockerRunPreview,
  buildImageVolumeDefaults,
  createEmptyEnvRow,
  createEmptyPortRow,
  createEmptyVolumeRow,
  createFormSnapshot,
  createInitialContainerFormState,
  formatEnvRowsToText,
  isEnvRowEmpty,
  isPortRowEmpty,
  isVolumeRowEmpty,
  parseEnvLines,
  parseEnvText,
  parseInspectPorts,
  parseInspectVolumes,
  parsePortSpec,
  splitCommandLine,
  validateContainerForm,
  type ContainerFormState,
  type ContainerPortRow,
  type ContainerVolumeRow,
} from '../hooks/dockerContainerForm'

const props = defineProps<{
  windowId?: string
  connectionId?: string
  containerId?: string
  host?: string
}>()

const desktopStore = useDesktopStore()
const settingsStore = useSettingsStore()
const sshStore = useSshStore()

const loadingImages = ref(false)
const loadingVolumes = ref(false)
const loadingContainer = ref(false)
const loadingImageDefaults = ref(false)
const creatingContainer = ref(false)

const images = ref<DockerImage[]>([])
const volumes = ref<DockerVolume[]>([])
const form = ref<ContainerFormState>(createInitialContainerFormState(!props.containerId))
const submitted = ref(false)

const envEditorMode = ref<'table' | 'bulk'>('table')
const envBulkText = ref('')
const envSearch = ref('')

const advancedExpanded = ref<string[]>([])
const cmdSplitInput = ref('')
const entrypointSplitInput = ref('')
const showCmdSplit = ref(false)
const showEntrypointSplit = ref(false)

const showCommandPreview = ref(false)
const pickerVisible = ref(false)
const activeVolumeRowId = ref<string | null>(null)

interface PendingImageDefaults {
  imageName: string
  ports: ContainerPortRow[]
  volumes: ContainerVolumeRow[]
}
const pendingImageDefaults = ref<PendingImageDefaults | null>(null)

const savedSnapshot = ref(createFormSnapshot(form.value))
const confirmingUnsavedChanges = ref(false)
let bypassCloseConfirm = false
let imageDefaultsRequestId = 0
let applyingInspect = false
let portsTouchedByUser = false
let volumesTouchedByUser = false

const basicSectionRef = ref<HTMLElement | null>(null)
const portsSectionRef = ref<HTMLElement | null>(null)
const volumesSectionRef = ref<HTMLElement | null>(null)
const envsSectionRef = ref<HTMLElement | null>(null)
const advancedSectionRef = ref<HTMLElement | null>(null)

const activeConnectionId = computed(() => props.connectionId ?? sshStore.connectionId)
const editing = computed(() => Boolean(props.containerId))

const createImageOptions = computed(() => {
  const options = images.value
    .filter((item) => item.repository && item.tag && !item.dangling)
    .map((item) => {
      const imageName = `${item.repository}:${item.tag}`
      const tags: string[] = []
      if (item.size) tags.push(item.size)
      if (item.inUse) tags.push('使用中')
      return {
        label: tags.length > 0 ? `${imageName} (${tags.join(' · ')})` : imageName,
        value: imageName,
      }
    })
  const current = form.value.image.trim()
  if (current && !options.some((option) => option.value === current)) {
    options.unshift({ label: current, value: current })
  }
  return options
})

const volumeOptions = computed(() => {
  const options = volumes.value
    .filter((item) => item.name)
    .map((item) => ({
      label: item.driver ? `${item.name} (${item.driver})` : item.name,
      value: item.name,
    }))
  for (const row of form.value.volumes) {
    const source = row.source.trim()
    if (row.type === 'volume' && source && !options.some((opt) => opt.value === source)) {
      options.unshift({ label: source, value: source })
    }
  }
  return options
})

const selectedImage = computed(() =>
  images.value.find((item) => `${item.repository}:${item.tag}` === form.value.image.trim()),
)

const effectiveFormState = computed<ContainerFormState>(() => {
  if (envEditorMode.value === 'bulk') {
    return {
      ...form.value,
      envs: parseEnvText(envBulkText.value),
    }
  }
  return form.value
})

const validation = computed(() => validateContainerForm(effectiveFormState.value))
const isDirty = computed(() => createFormSnapshot(effectiveFormState.value) !== savedSnapshot.value)
const dockerRunPreview = computed(() => buildDockerRunPreview(effectiveFormState.value))

const activePortCount = computed(
  () => form.value.ports.filter((row) => !isPortRowEmpty(row)).length,
)
const activeVolumeCount = computed(
  () => form.value.volumes.filter((row) => !isVolumeRowEmpty(row)).length,
)
const activeEnvCount = computed(
  () => effectiveFormState.value.envs.filter((row) => !isEnvRowEmpty(row)).length,
)
const activeAdvancedCount = computed(
  () =>
    form.value.cmd.filter((item) => item.trim()).length +
    form.value.entrypoint.filter((item) => item.trim()).length,
)

const filteredEnvRows = computed(() => {
  const keyword = envSearch.value.trim().toLowerCase()
  if (!keyword) {
    return form.value.envs
  }
  return form.value.envs.filter(
    (row) =>
      row.key.toLowerCase().includes(keyword) || row.value.toLowerCase().includes(keyword),
  )
})

const activeVolumeInitialPath = computed(() => {
  const row = form.value.volumes.find((item) => item.id === activeVolumeRowId.value)
  const source = row?.source.trim() ?? ''
  return source.startsWith('/') ? source : '/'
})

const restartPolicyOptions = [
  { label: '不重启 (no)', value: 'no' },
  { label: '始终重启 (always)', value: 'always' },
  { label: '除非手动停止 (unless-stopped)', value: 'unless-stopped' },
  { label: '失败时重启 (on-failure)', value: 'on-failure' },
]

const protocolOptions = [
  { label: 'TCP', value: 'tcp' },
  { label: 'UDP', value: 'udp' },
]

const volumeTypeOptions = [
  { label: '宿主机路径', value: 'bind' },
  { label: '命名卷', value: 'volume' },
]

const volumePermissionOptions = [
  { label: '读写', value: false },
  { label: '只读', value: true },
]

const sectionCardClass = computed(() =>
  settingsStore.isDark
    ? 'border-[rgba(148,163,184,0.16)] bg-[rgba(15,23,42,0.42)]'
    : 'border-[rgba(148,163,184,0.26)] bg-[rgba(255,255,255,0.72)]',
)

const mutedTextClass = computed(() =>
  settingsStore.isDark ? 'text-[#94a3b8]' : 'text-[#64748b]',
)

function requireConnectionId() {
  const connectionId = activeConnectionId.value
  if (!connectionId) {
    throw new Error('当前没有可用的 Docker 连接。')
  }
  return connectionId
}

function syncSavedSnapshot() {
  savedSnapshot.value = createFormSnapshot(effectiveFormState.value)
}

function markPortsTouched() {
  portsTouchedByUser = true
}

function markVolumesTouched() {
  volumesTouchedByUser = true
}

function addPortRow() {
  markPortsTouched()
  form.value.ports.push(createEmptyPortRow())
}

function removePortRow(id: string) {
  markPortsTouched()
  form.value.ports = form.value.ports.filter((row) => row.id !== id)
}

function fillHostPortFromContainer(row: ContainerPortRow) {
  markPortsTouched()
  row.hostPort = row.containerPort
  row.fromImageDefault = false
}

function addVolumeRow() {
  markVolumesTouched()
  form.value.volumes.push(createEmptyVolumeRow('bind'))
}

function removeVolumeRow(id: string) {
  markVolumesTouched()
  form.value.volumes = form.value.volumes.filter((row) => row.id !== id)
}

function handleVolumeTypeChange(row: ContainerVolumeRow, nextType: 'bind' | 'volume') {
  markVolumesTouched()
  row.type = nextType
  row.fromImageDefault = false
}

function openVolumePicker(row: ContainerVolumeRow) {
  activeVolumeRowId.value = row.id
  pickerVisible.value = true
}

function handleVolumePathPicked(payload: FilePickerConfirmPayload) {
  const pickedPath = payload.selections[0]?.path || payload.currentPath
  if (!pickedPath || !activeVolumeRowId.value) return
  const target = form.value.volumes.find((item) => item.id === activeVolumeRowId.value)
  if (target) {
    markVolumesTouched()
    target.type = 'bind'
    target.source = pickedPath
    target.fromImageDefault = false
  }
}

function addEnvRow() {
  if (envEditorMode.value === 'bulk') {
    switchEnvMode('table')
  }
  envSearch.value = ''
  form.value.envs.push(createEmptyEnvRow())
}

function removeEnvRow(id: string) {
  form.value.envs = form.value.envs.filter((row) => row.id !== id)
}

function switchEnvMode(mode: 'table' | 'bulk') {
  if (envEditorMode.value === mode) return
  if (mode === 'bulk') {
    envBulkText.value = formatEnvRowsToText(form.value.envs)
    envEditorMode.value = 'bulk'
  } else {
    form.value.envs = parseEnvText(envBulkText.value)
    envEditorMode.value = 'table'
  }
}

function addArgItem(field: 'cmd' | 'entrypoint') {
  form.value[field].push('')
}

function removeArgItem(field: 'cmd' | 'entrypoint', index: number) {
  form.value[field].splice(index, 1)
}

function applyCommandSplit(field: 'cmd' | 'entrypoint') {
  const raw = field === 'cmd' ? cmdSplitInput.value : entrypointSplitInput.value
  const parsed = splitCommandLine(raw)
  if (parsed.length === 0) {
    getUiApi().message.warning('请输入要拆分的命令字符串。')
    return
  }
  form.value[field] = parsed
  if (field === 'cmd') {
    cmdSplitInput.value = ''
    showCmdSplit.value = false
  } else {
    entrypointSplitInput.value = ''
    showEntrypointSplit.value = false
  }
}

async function copyDockerRunPreview() {
  try {
    await navigator.clipboard.writeText(dockerRunPreview.value)
    getUiApi().message.success('已复制 docker run 命令。')
  } catch (error) {
    console.error('Failed to copy docker run preview', error)
    getUiApi().message.error('复制失败，请手动选中复制。')
  }
}

function applyPendingImageDefaults() {
  if (!pendingImageDefaults.value) return
  form.value.ports = pendingImageDefaults.value.ports
  form.value.volumes = pendingImageDefaults.value.volumes
  portsTouchedByUser = false
  volumesTouchedByUser = false
  pendingImageDefaults.value = null
  getUiApi().message.success('已应用镜像默认端口与挂载目录。')
}

async function fetchImageDefaults(image: DockerImage | undefined, forceApply = false) {
  const requestId = ++imageDefaultsRequestId
  pendingImageDefaults.value = null

  if (!image || !image.id) {
    if (!editing.value && !portsTouchedByUser && !volumesTouchedByUser) {
      form.value.ports = []
      form.value.volumes = []
    }
    return
  }

  loadingImageDefaults.value = true
  try {
    const connectionId = requireConnectionId()
    const defaults = await dockerApi.getImageCreateDefaults(connectionId, image.id)
    if (requestId !== imageDefaultsRequestId) {
      return
    }

    const imageName = `${image.repository}:${image.tag}`
    const nextPorts = defaults.ports
      .map((spec) => parsePortSpec(spec, true))
      .filter((row): row is ContainerPortRow => Boolean(row))
    const nextVolumes = buildImageVolumeDefaults(imageName, defaults.volumes)

    const hasExistingConfig =
      activePortCount.value > 0 || activeVolumeCount.value > 0

    if (forceApply) {
      form.value.ports = nextPorts
      form.value.volumes = nextVolumes
      portsTouchedByUser = false
      volumesTouchedByUser = false
      if (nextPorts.length === 0 && nextVolumes.length === 0) {
        getUiApi().message.info('该镜像未声明默认暴露端口或挂载目录。')
      } else {
        getUiApi().message.success(
          `已提取 ${nextPorts.length} 个端口、${nextVolumes.length} 个挂载目录。`,
        )
      }
      return
    }

    if (editing.value || portsTouchedByUser || volumesTouchedByUser || hasExistingConfig) {
      if (nextPorts.length > 0 || nextVolumes.length > 0) {
        pendingImageDefaults.value = {
          imageName,
          ports: nextPorts,
          volumes: nextVolumes,
        }
      }
      return
    }

    form.value.ports = nextPorts
    form.value.volumes = nextVolumes
  } catch (error) {
    if (requestId === imageDefaultsRequestId) {
      console.error('Failed to load Docker image create defaults', error)
      getUiApi().message.warning(
        error instanceof Error ? error.message : '提取镜像端口和目录失败。',
      )
    }
  } finally {
    if (requestId === imageDefaultsRequestId) {
      loadingImageDefaults.value = false
    }
  }
}

async function loadImages() {
  loadingImages.value = true
  try {
    const connectionId = requireConnectionId()
    const result = await dockerApi.listImages(connectionId, { page: 1, pageSize: 100 })
    images.value = result.items
  } catch (error) {
    console.error('Failed to load Docker images', error)
    getUiApi().message.error(error instanceof Error ? error.message : '加载镜像列表失败。')
  } finally {
    loadingImages.value = false
  }
}

async function loadVolumes() {
  loadingVolumes.value = true
  try {
    const connectionId = requireConnectionId()
    volumes.value = await dockerApi.listVolumes(connectionId)
  } catch (error) {
    console.error('Failed to load Docker volumes', error)
  } finally {
    loadingVolumes.value = false
  }
}

async function refreshResources() {
  await Promise.all([loadImages(), loadVolumes()])
}

async function loadContainer() {
  if (!props.containerId) {
    syncSavedSnapshot()
    return
  }

  loadingContainer.value = true
  try {
    const inspect = await dockerApi.inspectContainer(requireConnectionId(), props.containerId)
    if (inspect.State?.Running) {
      throw new Error('只能编辑已停止的容器。')
    }
    applyingInspect = true
    const cmd = [...(inspect.Config?.Cmd ?? [])]
    const entrypoint = [...(inspect.Config?.Entrypoint ?? [])]
    form.value = {
      image: inspect.Config?.Image ?? '',
      name: inspect.Name?.replace(/^\//, '') ?? '',
      restartPolicy: inspect.HostConfig?.RestartPolicy?.Name || 'no',
      start: false,
      ports: parseInspectPorts(inspect),
      volumes: parseInspectVolumes(inspect),
      envs: parseEnvLines(inspect.Config?.Env ?? []),
      cmd,
      entrypoint,
    }
    envBulkText.value = formatEnvRowsToText(form.value.envs)
    if (cmd.length > 0 || entrypoint.length > 0) {
      advancedExpanded.value = ['advanced']
    }
    applyingInspect = false
    pendingImageDefaults.value = null
    syncSavedSnapshot()
  } catch (error) {
    applyingInspect = false
    console.error('Failed to load container configuration', error)
    getUiApi().message.error(error instanceof Error ? error.message : '加载容器配置失败。')
  } finally {
    loadingContainer.value = false
  }
}

function confirmDiscardUnsavedChanges() {
  if (bypassCloseConfirm || !isDirty.value) {
    return Promise.resolve(true)
  }
  if (confirmingUnsavedChanges.value) {
    return Promise.resolve(false)
  }

  confirmingUnsavedChanges.value = true
  return new Promise<boolean>((resolve) => {
    let settled = false
    const settle = (value: boolean) => {
      if (settled) return
      settled = true
      confirmingUnsavedChanges.value = false
      resolve(value)
    }

    getUiApi().dialog.warning({
      title: '存在未保存的修改',
      content: '关闭窗口将丢失当前未保存的容器配置，是否继续？',
      positiveText: '放弃修改',
      negativeText: '继续编辑',
      onPositiveClick: () => settle(true),
      onNegativeClick: () => settle(false),
      onClose: () => settle(false),
      onMaskClick: () => settle(false),
    })
  })
}

function requestClose() {
  if (props.windowId) {
    void desktopStore.requestCloseWindow(props.windowId)
  }
}

function forceCloseWindow() {
  bypassCloseConfirm = true
  if (props.windowId) {
    desktopStore.closeWindow(props.windowId)
  }
}

async function scrollToSection(section: 'basic' | 'ports' | 'volumes' | 'envs' | 'advanced') {
  if (section === 'advanced' && !advancedExpanded.value.includes('advanced')) {
    advancedExpanded.value = ['advanced']
  }
  await nextTick()
  const targetMap = {
    basic: basicSectionRef.value,
    ports: portsSectionRef.value,
    volumes: volumesSectionRef.value,
    envs: envsSectionRef.value,
    advanced: advancedSectionRef.value,
  }
  targetMap[section]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function submitContainer() {
  if (envEditorMode.value === 'bulk') {
    form.value.envs = parseEnvText(envBulkText.value)
  }
  submitted.value = true

  const resultValidation = validation.value
  if (!resultValidation.valid) {
    const firstError = resultValidation.errors[0]
    if (firstError) {
      getUiApi().message.error(firstError.message)
      await scrollToSection(firstError.section)
    }
    return
  }

  creatingContainer.value = true
  try {
    const connectionId = requireConnectionId()
    const payload: DockerCreateContainerPayload = buildCreateContainerPayload(form.value)
    const result = props.containerId
      ? await dockerApi.replaceContainer(connectionId, props.containerId, payload)
      : await dockerApi.createContainer(connectionId, payload)
    window.dispatchEvent(new CustomEvent('docker:container-created', { detail: { connectionId } }))
    const containerId = 'newContainerId' in result ? result.newContainerId : result.containerId
    getUiApi().message.success(
      editing.value
        ? `容器保存成功，新 ID：${containerId.slice(0, 12)}`
        : `容器创建成功：${containerId.slice(0, 12)}`,
    )
    syncSavedSnapshot()
    forceCloseWindow()
  } catch (error) {
    console.error('Failed to create container', error)
    getUiApi().message.error(error instanceof Error ? error.message : '创建容器失败。')
  } finally {
    creatingContainer.value = false
  }
}

onMounted(() => {
  if (props.windowId) {
    desktopStore.setWindowBeforeClose(props.windowId, confirmDiscardUnsavedChanges)
  }
  void Promise.all([loadImages(), loadVolumes(), loadContainer()])
})

onBeforeUnmount(() => {
  if (props.windowId) {
    desktopStore.setWindowBeforeClose(props.windowId)
  }
})

watch(
  () => form.value.image,
  () => {
    if (applyingInspect) return
    void fetchImageDefaults(selectedImage.value, false)
  },
  { flush: 'sync' },
)
</script>

<template>
  <div
    class="flex h-full flex-col overflow-hidden"
    :class="
      settingsStore.isDark
        ? 'bg-[linear-gradient(180deg,rgba(15,23,42,0.18),rgba(15,23,42,0.06))]'
        : 'bg-[linear-gradient(180deg,rgba(255,255,255,0.7),rgba(226,232,240,0.36))]'
    "
  >
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-[12px] border-b px-[18px] py-[12px]"
      :class="
        settingsStore.isDark
          ? 'border-[rgba(148,163,184,0.14)] text-[#e2e8f0]'
          : 'border-[rgba(148,163,184,0.22)] text-[#1e293b]'
      "
    >
      <div class="flex min-w-0 items-center gap-[8px]">
        <NIcon :size="20"><LogoDocker /></NIcon>
        <h2 class="m-0 text-[17px] font-600">{{ editing ? '编辑容器' : '新建容器' }}</h2>
        <span
          v-if="isDirty"
          class="rounded-full px-[9px] py-[2px] text-[12px] font-600"
          :class="
            settingsStore.isDark
              ? 'bg-[rgba(251,191,36,0.16)] text-[#fbbf24]'
              : 'bg-[rgba(245,158,11,0.14)] text-[#b45309]'
          "
        >
          未保存
        </span>
      </div>

      <NButton

        round

        ghost
        size="small"
        :loading="loadingImages || loadingVolumes"
        @click="refreshResources"
      >
        <template #icon>
          <NIcon><RefreshOutline /></NIcon>
        </template>
        刷新镜像与卷
      </NButton>
    </div>

    <NSpin
      :show="loadingImages || loadingContainer"
      class="create-container-body min-h-0 flex-1 overflow-hidden"
    >
      <div
        class="h-full min-h-0 overflow-auto p-[16px] app-scrollbar"
        :class="settingsStore.isDark ? 'app-scrollbar-dark' : 'app-scrollbar-light'"
      >
        <div class="flex flex-col gap-[14px]">
          <!-- 基础配置 -->
          <section
            ref="basicSectionRef"
            class="rounded-[12px] border p-[14px]"
            :class="sectionCardClass"
          >
            <div class="mb-[12px] flex items-center justify-between gap-[8px]">
              <h3 class="m-0 text-[14px] font-600">基础配置</h3>
            </div>

            <NForm label-placement="top">
              <NGrid :cols="2" :x-gap="12" responsive="screen">
                <NFormItemGi
                  label="镜像"
                  required
                  :validation-status="submitted && validation.imageError ? 'error' : undefined"
                  :feedback="submitted ? validation.imageError : undefined"
                >
                  <NSelect
                    :value="form.image || null"
                    :options="createImageOptions"
                    filterable
                    tag
                    clearable
                    placeholder="请输入镜像"
                    @update:value="(value: string | null) => { form.image = value ?? '' }"
                  />
                </NFormItemGi>
                <NFormItemGi
                  label="容器名称"
                  :validation-status="validation.nameError ? 'error' : undefined"
                  :feedback="validation.nameError"
                >
                  <NInput
                    v-model:value="form.name"
                    clearable
                    placeholder="请输入容器名称"
                  />
                </NFormItemGi>
              </NGrid>

              <NGrid :cols="2" :x-gap="12" responsive="screen">
                <NFormItemGi label="重启策略" :show-feedback="false">
                  <NSelect
                    v-model:value="form.restartPolicy"
                    placeholder="请选择重启策略"
                    :options="restartPolicyOptions"
                  />
                </NFormItemGi>
                <NFormItemGi
                  :label="editing ? '保存后立即启动' : '创建后立即启动'"
                  :show-feedback="false"
                >
                  <div class="flex h-[34px] items-center">
                    <NSwitch v-model:value="form.start" />
                  </div>
                </NFormItemGi>
              </NGrid>
            </NForm>

            <NAlert
              v-if="pendingImageDefaults"
              type="info"
              :bordered="false"
              class="mt-[12px] rounded-[8px]"
            >
              <div class="flex flex-wrap items-center justify-between gap-[8px]">
                <span class="text-[12px]">
                  镜像 <code>{{ pendingImageDefaults.imageName }}</code> 包含默认配置（{{
                    pendingImageDefaults.ports.length
                  }}
                  个端口、{{ pendingImageDefaults.volumes.length }} 个挂载目录），未自动覆盖当前配置。
                </span>
                <NSpace size="small">
                  <NButton round ghost size="small" @click="applyPendingImageDefaults">
                    应用默认配置
                  </NButton>
                  <NButton round quaternary size="small" @click="pendingImageDefaults = null">
                    忽略
                  </NButton>
                </NSpace>
              </div>
            </NAlert>
          </section>

          <!-- 端口映射 -->
          <section
            ref="portsSectionRef"
            class="rounded-[12px] border p-[14px]"
            :class="sectionCardClass"
          >
            <div class="mb-[10px] flex flex-wrap items-center justify-between gap-[8px]">
              <div class="flex items-center gap-[8px]">
                <h3 class="m-0 text-[14px] font-600">端口映射</h3>
                <NTag size="small" round :bordered="false">{{ activePortCount }}</NTag>
              </div>
              <NSpace size="small">
                <NButton
                  round
                  ghost
                  v-if="selectedImage"
                  size="small"
                  :loading="loadingImageDefaults"
                  @click="fetchImageDefaults(selectedImage, true)"
                >
                  <template #icon>
                    <NIcon><SparklesOutline /></NIcon>
                  </template>
                  从镜像提取
                </NButton>
                <NButton round ghost size="small" @click="addPortRow">
                  <template #icon>
                    <NIcon><AddOutline /></NIcon>
                  </template>
                  添加端口
                </NButton>
              </NSpace>
            </div>

            <div v-if="form.ports.length > 0" class="flex flex-col gap-[8px]">
              <div
                class="port-grid grid items-center gap-[8px] px-[2px] text-[12px]"
                :class="mutedTextClass"
              >
                <span>监听 IP</span>
                <span>宿主机端口</span>
                <span>容器端口 *</span>
                <span>协议</span>
                <span />
              </div>

              <div v-for="row in form.ports" :key="row.id" class="flex flex-col gap-[4px]">
                <div class="port-grid grid items-center gap-[8px]">
                  <NInput
                    v-model:value="row.hostIp"
                    placeholder="请输入监听 IP"
                    @update:value="markPortsTouched"
                  />
                  <NInput
                    v-model:value="row.hostPort"
                    placeholder="请输入宿主机端口"
                    @update:value="markPortsTouched"
                  />
                  <NInput
                    v-model:value="row.containerPort"
                    placeholder="请输入容器端口"
                    :status="validation.portRowErrors[row.id] ? 'error' : undefined"
                    @update:value="markPortsTouched"
                  />
                  <NSelect
                    v-model:value="row.protocol"
                    :options="protocolOptions"
                    @update:value="markPortsTouched"
                  />
                  <NButton
                    quaternary
                    circle
                    type="error"
                    aria-label="删除端口映射"
                    @click="removePortRow(row.id)"
                  >
                    <template #icon>
                      <NIcon><TrashOutline /></NIcon>
                    </template>
                  </NButton>
                </div>

                <div
                  v-if="!row.hostPort.trim() && row.containerPort.trim() && !validation.portRowErrors[row.id]"
                  class="flex items-center pl-[2px]"
                >
                  <NButton round ghost size="small" @click="fillHostPortFromContainer(row)">
                    同容器端口 ({{ row.containerPort }})
                  </NButton>
                </div>

                <div
                  v-if="(submitted || !isPortRowEmpty(row)) && validation.portRowErrors[row.id]"
                  class="pl-[2px] text-[12px] text-[#ef4444]"
                >
                  {{ validation.portRowErrors[row.id] }}
                </div>
              </div>
            </div>
          </section>

          <!-- 卷挂载 -->
          <section
            ref="volumesSectionRef"
            class="rounded-[12px] border p-[14px]"
            :class="sectionCardClass"
          >
            <div class="mb-[10px] flex flex-wrap items-center justify-between gap-[8px]">
              <div class="flex items-center gap-[8px]">
                <h3 class="m-0 text-[14px] font-600">卷挂载</h3>
                <NTag size="small" round :bordered="false">{{ activeVolumeCount }}</NTag>
              </div>
              <NSpace size="small">
                <NButton round ghost size="small" @click="addVolumeRow">
                  <template #icon>
                    <NIcon><AddOutline /></NIcon>
                  </template>
                  添加挂载
                </NButton>
              </NSpace>
            </div>

            <div v-if="form.volumes.length > 0" class="flex flex-col gap-[8px]">
              <div
                class="volume-grid grid items-center gap-[8px] px-[2px] text-[12px]"
                :class="mutedTextClass"
              >
                <span>挂载类型</span>
                <span>宿主机路径 / 命名卷 *</span>
                <span>容器内路径 *</span>
                <span>权限</span>
                <span />
              </div>

              <div v-for="row in form.volumes" :key="row.id" class="flex flex-col gap-[4px]">
                <div class="volume-grid grid items-center gap-[8px]">
                  <NSelect
                    :value="row.type"
                    :options="volumeTypeOptions"
                    @update:value="(val: 'bind' | 'volume') => handleVolumeTypeChange(row, val)"
                  />

                  <div v-if="row.type === 'bind'" class="flex min-w-0 items-center gap-[6px]">
                    <NInput
                      v-model:value="row.source"
                      placeholder="请输入宿主机路径"
                      :status="validation.volumeRowErrors[row.id] ? 'error' : undefined"
                      @update:value="markVolumesTouched"
                    />
                    <NButton
                      ghost
                      aria-label="浏览宿主机路径"
                      :disabled="!activeConnectionId"
                      title="浏览宿主机路径"
                      @click="openVolumePicker(row)"
                    >
                      <template #icon>
                        <NIcon><FolderOpenOutline /></NIcon>
                      </template>
                    </NButton>
                  </div>

                  <NSelect
                    v-else
                    :value="row.source || null"
                    filterable
                    tag
                    clearable
                    :loading="loadingVolumes"
                    :options="volumeOptions"
                    placeholder="请输入命名卷"
                    :status="validation.volumeRowErrors[row.id] ? 'error' : undefined"
                    @update:value="
                      (val: string | null) => {
                        markVolumesTouched()
                        row.source = val ?? ''
                      }
                    "
                  />

                  <NInput
                    v-model:value="row.destination"
                    placeholder="请输入容器内路径"
                    :status="validation.volumeRowErrors[row.id] ? 'error' : undefined"
                    @update:value="markVolumesTouched"
                  />

                  <NSelect
                    v-model:value="row.readOnly"
                    :options="volumePermissionOptions"
                    @update:value="markVolumesTouched"
                  />

                  <NButton
                    quaternary
                    circle
                    type="error"
                    aria-label="删除卷挂载"
                    @click="removeVolumeRow(row.id)"
                  >
                    <template #icon>
                      <NIcon><TrashOutline /></NIcon>
                    </template>
                  </NButton>
                </div>

                <div
                  v-if="(submitted || !isVolumeRowEmpty(row)) && validation.volumeRowErrors[row.id]"
                  class="pl-[2px] text-[12px] text-[#ef4444]"
                >
                  {{ validation.volumeRowErrors[row.id] }}
                </div>
              </div>
            </div>
          </section>

          <!-- 环境变量 -->
          <section
            ref="envsSectionRef"
            class="rounded-[12px] border p-[14px]"
            :class="sectionCardClass"
          >
            <div class="mb-[10px] flex flex-wrap items-center justify-between gap-[8px]">
              <div class="flex items-center gap-[8px]">
                <h3 class="m-0 text-[14px] font-600">环境变量</h3>
                <NTag size="small" round :bordered="false">{{ activeEnvCount }}</NTag>
              </div>
              <NSpace size="small" align="center">
                <NButtonGroup size="small">
                  <NButton
                    round
                    :aria-pressed="envEditorMode === 'table'"
                    :type="envEditorMode === 'table' ? 'primary' : 'default'"
                    :secondary="envEditorMode === 'table'"
                    @click="switchEnvMode('table')"
                  >
                    表格编辑
                  </NButton>
                  <NButton
                    round
                    :aria-pressed="envEditorMode === 'bulk'"
                    :type="envEditorMode === 'bulk' ? 'primary' : 'default'"
                    :secondary="envEditorMode === 'bulk'"
                    @click="switchEnvMode('bulk')"
                  >
                    批量文本
                  </NButton>
                </NButtonGroup>
                <NButton
                  round
                  ghost
                  v-if="envEditorMode === 'table'"
                  size="small"
                  @click="addEnvRow"
                >
                  <template #icon>
                    <NIcon><AddOutline /></NIcon>
                  </template>
                  添加变量
                </NButton>
              </NSpace>
            </div>

            <template v-if="envEditorMode === 'table'">
              <div v-if="form.envs.length >= 5 || envSearch" class="mb-[10px]">
                <NInput
                  v-model:value="envSearch"
                  clearable
                  placeholder="请输入搜索关键字"
                >
                  <template #prefix>
                    <NIcon><SearchOutline /></NIcon>
                  </template>
                </NInput>
              </div>

              <div v-if="filteredEnvRows.length > 0" class="flex flex-col gap-[8px]">
                <div
                  class="env-grid grid items-center gap-[8px] px-[2px] text-[12px]"
                  :class="mutedTextClass"
                >
                  <span>变量名</span>
                  <span />
                  <span>变量值</span>
                  <span />
                </div>

                <div v-for="row in filteredEnvRows" :key="row.id" class="flex flex-col gap-[4px]">
                  <div class="env-grid grid items-center gap-[8px]">
                    <NInput
                      v-model:value="row.key"
                      placeholder="请输入变量名"
                      class="font-mono"
                      :status="validation.envRowErrors[row.id] ? 'error' : undefined"
                    />
                    <span class="text-center font-mono text-[12px]" :class="mutedTextClass">=</span>
                    <NInput
                      v-model:value="row.value"
                      placeholder="请输入变量值"
                      class="font-mono"
                    />
                    <NButton
                      quaternary
                      circle
                      type="error"
                      aria-label="删除环境变量"
                      @click="removeEnvRow(row.id)"
                    >
                      <template #icon>
                        <NIcon><TrashOutline /></NIcon>
                      </template>
                    </NButton>
                  </div>

                  <div
                    v-if="(submitted || !isEnvRowEmpty(row)) && validation.envRowErrors[row.id]"
                    class="pl-[2px] text-[12px] text-[#ef4444]"
                  >
                    {{ validation.envRowErrors[row.id] }}
                  </div>
                </div>
              </div>
            </template>

            <template v-else>
              <NInput
                v-model:value="envBulkText"
                type="textarea"
                :autosize="{ minRows: 5, maxRows: 12 }"
                class="font-mono"
                placeholder="请输入环境变量"
              />
              <div
                v-if="Object.keys(validation.envRowErrors).length > 0"
                class="mt-[6px] text-[12px] text-[#ef4444]"
              >
                {{ Object.values(validation.envRowErrors)[0] }}
              </div>
            </template>
          </section>

          <!-- 高级配置 -->
          <section
            ref="advancedSectionRef"
            class="rounded-[12px] border px-[14px] py-[10px]"
            :class="sectionCardClass"
          >
            <NCollapse v-model:expanded-names="advancedExpanded">
              <NCollapseItem name="advanced">
                <template #header>
                  <div class="flex items-center gap-[8px]">
                    <span class="text-[14px] font-600">高级配置（CMD / Entrypoint）</span>
                    <NTag v-if="activeAdvancedCount > 0" size="small" round :bordered="false">
                      {{ activeAdvancedCount }} 项参数
                    </NTag>
                  </div>
                </template>

                <div class="flex flex-col gap-[16px] pt-[4px]">
                  <!-- CMD -->
                  <div class="flex flex-col gap-[8px]">
                    <div class="flex flex-wrap items-center justify-between gap-[8px]">
                      <span class="text-[13px] font-500">启动命令 CMD</span>
                      <NSpace size="small">
                        <NButton round ghost size="small" @click="showCmdSplit = !showCmdSplit">
                          从命令拆分
                        </NButton>
                        <NButton round ghost size="small" @click="addArgItem('cmd')">
                          <template #icon>
                            <NIcon><AddOutline /></NIcon>
                          </template>
                          添加参数
                        </NButton>
                      </NSpace>
                    </div>

                    <div v-if="showCmdSplit" class="flex gap-[6px]">
                      <NInput
                        v-model:value="cmdSplitInput"
                        class="font-mono"
                        placeholder="请输入启动命令"
                        @keyup.enter="applyCommandSplit('cmd')"
                      />
                      <NButton round ghost @click="applyCommandSplit('cmd')">
                        拆分填入
                      </NButton>
                    </div>

                    <div v-if="form.cmd.length > 0" class="flex flex-col gap-[6px]">
                      <div
                        v-for="(_, index) in form.cmd"
                        :key="`cmd-${index}`"
                        class="flex items-center gap-[8px]"
                      >
                        <span class="w-[28px] shrink-0 text-right font-mono text-[12px]" :class="mutedTextClass">
                          #{{ index + 1 }}
                        </span>
                        <NInput
                          v-model:value="form.cmd[index]"
                          class="font-mono"
                          placeholder="请输入参数"
                          @keyup.enter="index === form.cmd.length - 1 && addArgItem('cmd')"
                        />
                        <NButton
                          quaternary
                          circle
                          type="error"
                          aria-label="删除 CMD 参数"
                          @click="removeArgItem('cmd', index)"
                        >
                          <template #icon>
                            <NIcon><TrashOutline /></NIcon>
                          </template>
                        </NButton>
                      </div>
                      <div
                        v-if="form.cmd.some((item) => item.trim())"
                        class="rounded-[6px] px-[8px] py-[4px] font-mono text-[12px]"
                        :class="
                          settingsStore.isDark
                            ? 'bg-[rgba(15,23,42,0.55)] text-[#cbd5e1]'
                            : 'bg-[rgba(15,23,42,0.05)] text-[#334155]'
                        "
                      >
                        {{ JSON.stringify(form.cmd.map((s) => s.trim()).filter(Boolean)) }}
                      </div>
                    </div>
                  </div>

                  <!-- Entrypoint -->
                  <div class="flex flex-col gap-[8px]">
                    <div class="flex flex-wrap items-center justify-between gap-[8px]">
                      <span class="text-[13px] font-500">Entrypoint</span>
                      <NSpace size="small">
                        <NButton
                          round
                          ghost
                          size="small"
                          @click="showEntrypointSplit = !showEntrypointSplit"
                        >
                          从命令拆分
                        </NButton>
                        <NButton round ghost size="small" @click="addArgItem('entrypoint')">
                          <template #icon>
                            <NIcon><AddOutline /></NIcon>
                          </template>
                          添加参数
                        </NButton>
                      </NSpace>
                    </div>

                    <div v-if="showEntrypointSplit" class="flex gap-[6px]">
                      <NInput
                        v-model:value="entrypointSplitInput"
                        class="font-mono"
                        placeholder="请输入 Entrypoint"
                        @keyup.enter="applyCommandSplit('entrypoint')"
                      />
                      <NButton
                        round
                        ghost
                        @click="applyCommandSplit('entrypoint')"
                      >
                        拆分填入
                      </NButton>
                    </div>

                    <div v-if="form.entrypoint.length > 0" class="flex flex-col gap-[6px]">
                      <div
                        v-for="(_, index) in form.entrypoint"
                        :key="`ep-${index}`"
                        class="flex items-center gap-[8px]"
                      >
                        <span class="w-[28px] shrink-0 text-right font-mono text-[12px]" :class="mutedTextClass">
                          #{{ index + 1 }}
                        </span>
                        <NInput
                          v-model:value="form.entrypoint[index]"
                          class="font-mono"
                          placeholder="请输入参数"
                          @keyup.enter="
                            index === form.entrypoint.length - 1 && addArgItem('entrypoint')
                          "
                        />
                        <NButton
                          quaternary
                          circle
                          type="error"
                          aria-label="删除 Entrypoint 参数"
                          @click="removeArgItem('entrypoint', index)"
                        >
                          <template #icon>
                            <NIcon><TrashOutline /></NIcon>
                          </template>
                        </NButton>
                      </div>
                      <div
                        v-if="form.entrypoint.some((item) => item.trim())"
                        class="rounded-[6px] px-[8px] py-[4px] font-mono text-[12px]"
                        :class="
                          settingsStore.isDark
                            ? 'bg-[rgba(15,23,42,0.55)] text-[#cbd5e1]'
                            : 'bg-[rgba(15,23,42,0.05)] text-[#334155]'
                        "
                      >
                        {{ JSON.stringify(form.entrypoint.map((s) => s.trim()).filter(Boolean)) }}
                      </div>
                    </div>
                  </div>
                </div>
              </NCollapseItem>
            </NCollapse>
          </section>
        </div>
      </div>
    </NSpin>

    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-[8px] border-t px-[18px] py-[12px] backdrop-blur-[14px] shadow-[0_-16px_36px_rgba(15,23,42,0.12)]"
      :class="
        settingsStore.isDark
          ? 'border-[rgba(148,163,184,0.14)] bg-[rgba(15,23,42,0.62)]'
          : 'border-[rgba(148,163,184,0.22)] bg-[rgba(248,250,252,0.68)]'
      "
    >
      <NButton round ghost @click="showCommandPreview = true">
        <template #icon>
          <NIcon><CodeSlashOutline /></NIcon>
        </template>
        命令预览
      </NButton>

      <NSpace class="ml-auto">
        <NButton round quaternary @click="requestClose">取消</NButton>
        <NButton round type="primary" :loading="creatingContainer" @click="submitContainer">{{
          editing ? '保存并重建' : '创建容器'
        }}</NButton>
      </NSpace>
    </div>

    <FilePickerDialog
      v-model:show="pickerVisible"
      :connection-id="activeConnectionId"
      :initial-path="activeVolumeInitialPath"
      mode="both"
      title="选择宿主机挂载路径"
      confirm-text="使用此路径"
      @confirm="handleVolumePathPicked"
    />

    <NModal
      v-model:show="showCommandPreview"
      preset="card"
      title="等效 docker run 命令预览"
      class="w-[620px] max-w-[92vw]"
    >
      <pre
        class="m-0 max-h-[360px] overflow-auto rounded-[8px] p-[12px] font-mono text-[12px] leading-[1.6] whitespace-pre-wrap break-all"
        :class="
          settingsStore.isDark
            ? 'bg-[rgba(15,23,42,0.85)] text-[#e2e8f0]'
            : 'bg-[#f1f5f9] text-[#0f172a]'
        "
      >{{ dockerRunPreview }}</pre>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <NButton round quaternary @click="showCommandPreview = false">关闭</NButton>
          <NButton round ghost @click="copyDockerRunPreview">
            <template #icon>
              <NIcon><CopyOutline /></NIcon>
            </template>
            复制命令
          </NButton>
        </div>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.create-container-body :deep(.n-spin-container),
.create-container-body :deep(.n-spin-content) {
  height: 100%;
  min-height: 0;
}

.port-grid {
  grid-template-columns: minmax(108px, 1.1fr) minmax(104px, 1fr) minmax(92px, 0.9fr) 92px 34px;
}

.volume-grid {
  grid-template-columns: 118px minmax(170px, 1.45fr) minmax(130px, 1.1fr) 88px 34px;
}

.env-grid {
  grid-template-columns: minmax(140px, 1fr) 16px minmax(180px, 1.4fr) 34px;
}
</style>
