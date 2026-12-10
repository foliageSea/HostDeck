<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { FolderOpenOutline, LogoDocker } from '@vicons/ionicons5'
import CodeEditor from '@/components/editor/CodeEditor.vue'
import { dockerApi, type DockerComposeCreatePayload, type DockerComposeProject } from '@/api/docker'
import { filesApi } from '@/api/files'
import { getUiApi } from '@/lib/ui'
import { useDesktopStore } from '@/stores/desktop'
import { useDockerOutputStore } from '@/stores/docker-output'
import { useSshStore } from '@/stores/ssh'
import { FilePickerDialog, type FilePickerConfirmPayload } from '@/views/Files/components'
import { basename, dirname, resolve } from '@/utils/path'
import {
  buildDockerComposePreview,
  COMPOSE_FILE_NAMES,
  COMPOSE_FILE_NAME_OPTIONS,
  COMPOSE_TEMPLATES,
  countEnvEntries,
  createComposeFormSnapshot,
  DEFAULT_COMPOSE_CONTENT,
  deriveComposeProjectName,
  validateComposeFields,
  validateComposeForm,
  validateComposeYaml,
} from '../hooks/dockerResourceForm'
import { getComposeConfigFiles } from '../hooks/dockerViewHelpers'

const props = defineProps<{
  windowId?: string
  connectionId?: string
  project?: DockerComposeProject
}>()

const desktopStore = useDesktopStore()
const sshStore = useSshStore()
const outputStore = useDockerOutputStore()
const connectionId = computed(() => props.connectionId ?? sshStore.connectionId)
const editing = computed(() => Boolean(props.project))
const loading = ref(false)
const loadError = ref('')
const canRetryLoad = ref(true)
const creating = ref(false)
const busy = computed(() => loading.value || creating.value)
const pickerVisible = ref(false)
const previewVisible = ref(false)
const editorTab = ref<'compose' | 'env'>('compose')
const yamlEditor = ref<InstanceType<typeof CodeEditor> | null>(null)
const submitted = ref(false)
const yamlChecked = ref(false)
const form = ref<DockerComposeCreatePayload>({
  projectName: '',
  workingDir: '',
  fileName: 'docker-compose.yml',
  content: editing.value ? '' : DEFAULT_COMPOSE_CONTENT,
  envContent: '',
  writeEnvFile: false,
  startAfterCreate: !editing.value,
})
const snapshot = ref(createComposeFormSnapshot(form.value))
const dirty = computed(() => createComposeFormSnapshot(form.value) !== snapshot.value)
const fields = computed(() => validateComposeFields(form.value))
const yamlError = computed(() =>
  yamlChecked.value ? validateComposeYaml(form.value.content) : undefined,
)
const envCount = computed(() => countEnvEntries(form.value.envContent ?? ''))
const preview = computed(() => buildDockerComposePreview(form.value))
const templateOptions = COMPOSE_TEMPLATES.map(({ key, label }) => ({ key, label }))
const fileNameOptions = computed(() => {
  const current = form.value.fileName
  return current && !COMPOSE_FILE_NAMES.some((name) => name === current)
    ? [...COMPOSE_FILE_NAME_OPTIONS, { label: current, value: current }]
    : COMPOSE_FILE_NAME_OPTIONS
})

let envBaseline = ''
let loadedComposePath = ''
let loadedEnvPath = ''
let loadedConnectionId: string | null = null
let confirming = false

function confirm(title: string, content: string, positiveText: string, negativeText = '取消') {
  if (confirming) return Promise.resolve(false)
  confirming = true
  return new Promise<boolean>((resolve) => {
    function finish(choice: boolean) {
      confirming = false
      resolve(choice)
    }
    getUiApi().dialog.warning({
      title,
      content,
      positiveText,
      negativeText,
      maskClosable: false,
      onPositiveClick: () => finish(true),
      onNegativeClick: () => finish(false),
      onClose: () => finish(false),
    })
  })
}

function confirmClose() {
  if (creating.value || confirming) return false
  return (
    !dirty.value || confirm('存在未保存的修改', '关闭窗口将丢失当前修改。', '放弃修改', '继续编辑')
  )
}

function requestClose() {
  if (props.windowId) void desktopStore.requestCloseWindow(props.windowId)
}

function setEnvFromDisk(content: string, path: string) {
  envBaseline = content
  loadedEnvPath = path
  form.value.envContent = content
  form.value.writeEnvFile = false
}

function syncEnvWriteIntent() {
  const content = form.value.envContent ?? ''
  form.value.writeEnvFile =
    content !== envBaseline ||
    Boolean(
      content && loadedEnvPath && resolve(form.value.workingDir.trim(), '.env') !== loadedEnvPath,
    )
}

function updateEnv(value: string) {
  if (value === form.value.envContent) return
  form.value.envContent = value
  syncEnvWriteIntent()
}

function updateWorkingDir(path: string) {
  form.value.workingDir = path
  syncEnvWriteIntent()
}

async function loadProjectForEditing() {
  const project = props.project
  if (!project) return
  const configFiles = getComposeConfigFiles(project)
  const config = configFiles[0]
  const id = connectionId.value
  if (configFiles.length > 1) {
    loadError.value = '暂不支持在此表单编辑使用多个配置文件的编排。'
    canRetryLoad.value = false
    return
  }
  if (!id || !config) {
    loadError.value = '无法定位编排配置文件。'
    return
  }

  const composePath = resolve(project.workingDir, config)
  const directory = dirname(composePath)
  const fileName = basename(composePath)
  const envPath = resolve(directory, '.env')
  if (project.workingDir && resolve(project.workingDir) !== directory) {
    loadError.value = '暂不支持在此表单编辑工作目录和配置文件目录不同的编排。'
    canRetryLoad.value = false
    return
  }
  loading.value = true
  loadError.value = ''
  try {
    const [content, entries] = await Promise.all([
      filesApi.readFile(id, composePath),
      filesApi.list(id, directory),
    ])
    const hasEnv = entries.some((item) => !item.isDirectory && item.filename === '.env')
    const envContent = hasEnv ? await filesApi.readFile(id, envPath) : ''
    form.value = {
      ...form.value,
      projectName: project.name,
      workingDir: directory,
      fileName,
      content,
    }
    loadedConnectionId = id
    loadedComposePath = composePath
    setEnvFromDisk(envContent, hasEnv ? envPath : '')
    snapshot.value = createComposeFormSnapshot(form.value)
  } catch {
    loadError.value = '读取编排配置或 .env 失败，请重试。'
  } finally {
    loading.value = false
  }
}

async function picked(selection: FilePickerConfirmPayload) {
  const path = selection.selections[0]?.path
  const id = connectionId.value
  if (!id || !path || busy.value || editing.value) return
  updateWorkingDir(path)
  if (!form.value.projectName.trim()) form.value.projectName = deriveComposeProjectName(path)

  loading.value = true
  try {
    const entries = await filesApi.list(id, path)
    const names = new Set(entries.filter((item) => !item.isDirectory).map((item) => item.filename))
    const composeName = [form.value.fileName.trim(), ...COMPOSE_FILE_NAMES].find((name) =>
      names.has(name),
    )
    const hasEnv = names.has('.env')
    const found = [composeName, hasEnv ? '.env' : undefined].filter(Boolean)
    if (
      !found.length ||
      !(await confirm(
        '加载已有配置？',
        found.join('、') + ' 将替换当前对应内容。',
        '加载配置',
        '保留当前内容',
      ))
    )
      return
    const composePath = composeName ? resolve(path, composeName) : ''
    const envPath = hasEnv ? resolve(path, '.env') : ''
    const [content, envContent] = await Promise.all([
      composePath ? filesApi.readFile(id, composePath) : undefined,
      envPath ? filesApi.readFile(id, envPath) : undefined,
    ])
    if (id !== connectionId.value) return
    if (composeName && content !== undefined) {
      form.value.fileName = composeName
      form.value.content = content
      loadedComposePath = composePath
      yamlChecked.value = false
    }
    if (envContent !== undefined) setEnvFromDisk(envContent, envPath)
    loadedConnectionId = id
  } catch {
    getUiApi().message.error('读取目录配置失败，已保留当前内容。')
  } finally {
    loading.value = false
  }
}

async function applyTemplate(key: string) {
  const template = COMPOSE_TEMPLATES.find((item) => item.key === key)
  if (!template || busy.value || template.content === form.value.content) return
  if (
    form.value.content.trim() &&
    form.value.content !== DEFAULT_COMPOSE_CONTENT &&
    !(await confirm('替换 Compose YAML？', '应用模板将替换当前 YAML 内容。', '应用模板'))
  )
    return
  form.value.content = template.content
  yamlChecked.value = false
  editorTab.value = 'compose'
}

async function confirmOverwrite(id: string, payload: DockerComposeCreatePayload) {
  let entries: Awaited<ReturnType<typeof filesApi.list>>
  try {
    entries = await filesApi.list(id, payload.workingDir)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('文件或目录不存在')) return true
    return confirm('无法检查目标文件', '继续保存可能覆盖目标目录中的同名配置。', '继续保存')
  }
  const known = loadedConnectionId === id
  const targets = [
    { name: payload.fileName, loadedPath: known ? loadedComposePath : '' },
    ...(payload.writeEnvFile ? [{ name: '.env', loadedPath: known ? loadedEnvPath : '' }] : []),
  ]
  const existing = targets
    .filter(
      ({ name, loadedPath }) =>
        entries.some((entry) => !entry.isDirectory && entry.filename === name) &&
        resolve(payload.workingDir, name) !== loadedPath,
    )
    .map(({ name }) => name)
  return !existing.length || confirm('覆盖已有配置？', existing.join('、'), '覆盖并保存')
}

async function submit() {
  if (busy.value || confirming || loadError.value) return
  submitted.value = true
  const payload = {
    ...form.value,
    projectName: form.value.projectName.trim(),
    workingDir: form.value.workingDir.trim(),
    fileName: form.value.fileName.trim(),
  }
  const validation = validateComposeForm(payload)
  if (validation.contentError) {
    yamlChecked.value = true
    editorTab.value = 'compose'
  }
  if (!validation.valid) return
  const id = connectionId.value
  if (!id || (editing.value && id !== loadedConnectionId)) {
    getUiApi().message.error('Docker 连接不可用，请重新打开编排表单。')
    return
  }

  creating.value = true
  try {
    if (!(await confirmOverwrite(id, payload))) return
    if (id !== connectionId.value) {
      getUiApi().message.error('Docker 连接已变更，请重新打开编排表单。')
      return
    }
    const action = editing.value ? '保存' : '创建'
    const title = action + '编排 · ' + payload.projectName
    const taskId = outputStore.createTask(id, title)
    desktopStore.openWindow(
      'docker-output',
      { taskId, title },
      { maximizable: false, parentId: props.windowId, resizable: false },
    )
    const result = await outputStore.runTask(taskId, ({ append, signal }) =>
      dockerApi.createComposeProjectStream(
        id,
        payload,
        (event) => {
          if (event.event === 'phase') append('> ' + event.data.message + '\n')
          else if (event.event === 'stdout' || event.event === 'stderr') append(event.data.text)
          else if (event.event === 'error') append('\n[错误] ' + event.data.message + '\n')
        },
        signal,
      ),
    )
    window.dispatchEvent(
      new CustomEvent('docker:compose-created', {
        detail: {
          connectionId: id,
          project: {
            configFiles: result.configFiles.join(', '),
            name: result.projectName,
            status: result.started ? 'running' : 'created',
            workingDir: result.workingDir,
          },
        },
      }),
    )
    if (result.started) getUiApi().message.success('编排项目已' + action + '并启动。')
    else if (payload.startAfterCreate)
      getUiApi().message.warning('编排项目已' + action + '，但启动失败。')
    else getUiApi().message.success('编排项目已' + action + '。')
    snapshot.value = createComposeFormSnapshot(form.value)
    if (props.windowId) desktopStore.closeWindow(props.windowId)
  } catch (error) {
    getUiApi().message.error(error instanceof Error ? error.message : '保存编排项目失败。')
  } finally {
    creating.value = false
  }
}

async function copyPreview() {
  try {
    await navigator.clipboard.writeText(preview.value)
    getUiApi().message.success('已复制命令。')
  } catch {
    getUiApi().message.error('复制失败，请手动复制。')
  }
}

onMounted(() => {
  if (props.windowId) desktopStore.setWindowBeforeClose(props.windowId, confirmClose)
  void loadProjectForEditing()
})
onBeforeUnmount(() => {
  if (props.windowId) desktopStore.setWindowBeforeClose(props.windowId)
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <header class="flex shrink-0 items-center gap-[8px] border-b px-[18px] py-[12px]">
      <NIcon :size="20"><LogoDocker /></NIcon>
      <h2 class="m-0 text-[17px] font-600">{{ editing ? '编辑编排' : '新建编排' }}</h2>
      <NTag v-if="dirty" size="small" type="warning" :bordered="false">未保存</NTag>
    </header>

    <NSpin :show="loading" class="compose-body min-h-0 flex-1 overflow-hidden">
      <div
        v-if="loadError"
        class="flex items-center justify-between gap-[12px] p-[16px]"
        role="alert"
      >
        <span>{{ loadError }}</span>
        <NButton round ghost v-if="canRetryLoad" @click="loadProjectForEditing">重试</NButton>
      </div>
      <div
        v-else
        class="flex h-full min-h-0 flex-col gap-[12px] overflow-auto p-[16px] app-scrollbar"
      >
        <NForm
          label-placement="top"
          :disabled="busy"
          class="shrink-0 rounded-[12px] border p-[14px]"
        >
          <NGrid :cols="2" :x-gap="12" class="compose-fields">
            <NFormItemGi
              label="项目名"
              required
              :feedback="submitted || form.projectName ? fields.projectNameError : undefined"
              :validation-status="
                (submitted || form.projectName) && fields.projectNameError ? 'error' : undefined
              "
            >
              <NInput
                v-model:value="form.projectName"
                :readonly="editing"
                placeholder="请输入项目名"
              />
            </NFormItemGi>
            <NFormItemGi
              label="文件名"
              required
              :feedback="submitted || form.fileName ? fields.fileNameError : undefined"
              :validation-status="
                (submitted || form.fileName) && fields.fileNameError ? 'error' : undefined
              "
            >
              <NInput v-if="editing" :value="form.fileName" readonly placeholder="请输入文件名" />
              <NSelect
                v-else
                v-model:value="form.fileName"
                :options="fileNameOptions"
                filterable
                tag
                placeholder="请输入文件名"
              />
            </NFormItemGi>
            <NFormItemGi
              label="配置文件目录"
              required
              :show-feedback="submitted && !!fields.workingDirError"
              :feedback="submitted ? fields.workingDirError : undefined"
              :validation-status="submitted && fields.workingDirError ? 'error' : undefined"
            >
              <div class="flex w-full min-w-0 gap-[8px]">
                <NInput
                  :value="form.workingDir"
                  :readonly="editing"
                  placeholder="请输入配置文件目录"
                  @update:value="updateWorkingDir"
                />
                <NButton
                  v-if="!editing"
                  circle
                  ghost
                  class="shrink-0"
                  aria-label="选择目录"
                  title="选择目录"
                  :disabled="!connectionId || busy"
                  @click="pickerVisible = true"
                >
                  <template #icon>
                    <NIcon aria-hidden="true"><FolderOpenOutline /></NIcon>
                  </template>
                </NButton>
              </div>
            </NFormItemGi>
            <NFormItemGi
              :label="editing ? '保存后立即启动' : '创建后立即启动'"
              :show-feedback="false"
            >
              <div class="flex h-[34px] items-center">
                <NSwitch v-model:value="form.startAfterCreate" />
              </div>
            </NFormItemGi>
          </NGrid>
        </NForm>

        <NTabs v-model:value="editorTab" type="line" class="compose-editor-tabs flex-1">
          <template #suffix>
            <NSpace v-if="editorTab === 'compose'" size="small">
              <NDropdown
                v-if="!editing"
                trigger="click"
                :options="templateOptions"
                @select="applyTemplate"
              >
                <NButton round ghost size="small" :disabled="busy">模板</NButton>
              </NDropdown>
              <NButton round ghost size="small" :disabled="busy" @click="yamlEditor?.formatDocument()"
                >格式化</NButton
              >
            </NSpace>
          </template>
          <NTabPane name="compose" tab="Compose YAML" display-directive="show">
            <div class="flex h-full min-h-0 flex-col gap-[6px]">
              <div v-if="yamlError" role="alert" class="text-[12px] text-[#ef4444]">
                {{ yamlError }}
              </div>
              <div
                class="min-h-0 flex-1 overflow-hidden rounded-[8px] border"
                @focusout="yamlChecked = true"
              >
                <CodeEditor
                  ref="yamlEditor"
                  v-model="form.content"
                  language="yaml"
                  :readonly="busy"
                />
              </div>
            </div>
          </NTabPane>
          <NTabPane name="env" display-directive="show:lazy">
            <template #tab>
              <span class="inline-flex items-center gap-[6px]"
                >.env
                <NTag v-if="envCount" size="small" round :bordered="false">{{
                  envCount
                }}</NTag></span
              >
            </template>
            <div class="h-full min-h-0 overflow-hidden rounded-[8px] border">
              <CodeEditor
                :model-value="form.envContent ?? ''"
                language="plaintext"
                :readonly="busy"
                @update:model-value="updateEnv"
              />
            </div>
          </NTabPane>
        </NTabs>
      </div>
    </NSpin>

    <footer
      class="flex shrink-0 flex-wrap items-center justify-between gap-[8px] border-t px-[18px] py-[12px]"
    >
      <NButton round ghost :disabled="busy || !!loadError" @click="previewVisible = true"
        >命令预览</NButton
      >
      <NSpace class="ml-auto">
        <NButton round quaternary :disabled="creating" @click="requestClose">取消</NButton>
        <NButton
          round
          type="primary"
          :disabled="loading || !!loadError"
          :loading="creating"
          @click="submit"
          >{{ editing ? '保存' : '创建' }}</NButton
        >
      </NSpace>
    </footer>

    <FilePickerDialog
      v-model:show="pickerVisible"
      :connection-id="connectionId"
      :initial-path="form.workingDir || '/'"
      mode="directory"
      title="选择配置文件目录"
      confirm-text="使用此目录"
      @confirm="picked"
    />
    <NModal
      v-model:show="previewVisible"
      preset="card"
      title="命令预览"
      style="width: min(620px, 92vw)"
    >
      <pre
        class="m-0 max-h-[360px] overflow-auto whitespace-pre-wrap break-all rounded-[8px] border p-[12px] font-mono text-[12px]"
        >{{ preview }}</pre
      >
      <template #footer>
        <NSpace justify="end">
          <NButton round quaternary @click="previewVisible = false">关闭</NButton>
          <NButton round ghost @click="copyPreview">复制命令</NButton>
        </NSpace>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.compose-body {
  container-type: inline-size;
}

.compose-body :deep(.n-spin-container),
.compose-body :deep(.n-spin-content) {
  height: 100%;
  min-height: 0;
}

.compose-fields {
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) !important;
}

.compose-editor-tabs {
  min-height: 180px;
}

.compose-editor-tabs :deep(.n-tabs-pane-wrapper),
.compose-editor-tabs :deep(.n-tab-pane) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.compose-editor-tabs :deep(.n-tab-pane) {
  height: 100%;
}

@container (max-width: 500px) {
  .compose-fields {
    grid-template-columns: minmax(0, 1fr) !important;
  }
}
</style>
