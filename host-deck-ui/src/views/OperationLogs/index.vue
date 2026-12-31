<script setup lang="ts">
import { h, onMounted, ref } from 'vue'
import { NButton, NDataTable, NTag, type DataTableColumns, type SelectOption } from 'naive-ui'
import { Renew, TrashCan } from '@vicons/carbon'
import {
  operationLogApi,
  type OperationLogItem,
  type OperationLogStatus,
} from '@/api/operation-log'
import { getUiApi } from '@/lib/ui'
import { useSettingsStore } from '@/stores/settings'

const settingsStore = useSettingsStore()

const loading = ref(false)
const logs = ref<OperationLogItem[]>([])
const category = ref('')
const status = ref<OperationLogStatus | ''>('')
const previewVisible = ref(false)
const previewTitle = ref('')
const previewContent = ref('')

const categoryOptions: SelectOption[] = [
  { label: '全部模块', value: '' },
  { label: 'Agent', value: 'agent' },
  { label: 'AI Agent', value: 'aiAgent' },
  { label: '连接', value: 'auth' },
  { label: '保存主机', value: 'server' },
  { label: '文件', value: 'file' },
  { label: 'Docker', value: 'docker' },
  { label: '端口转发', value: 'portForward' },
  { label: '安全浏览器', value: 'secureBrowser' },
  { label: '进程', value: 'process' },
  { label: '系统服务', value: 'systemd' },
  { label: '防火墙', value: 'firewall' },
]
const statusOptions: SelectOption[] = [
  { label: '全部状态', value: '' },
  { label: '成功', value: 'success' },
  { label: '失败', value: 'failed' },
]
const categoryLabels: Record<string, string> = {
  agent: 'Agent',
  aiAgent: 'AI Agent',
  auth: '连接',
  docker: 'Docker',
  file: '文件',
  portForward: '端口转发',
  secureBrowser: '安全浏览器',
  process: '进程',
  systemd: '系统服务',
  firewall: '防火墙',
  server: '保存主机',
}
const actionLabels: Record<string, string> = {
  apply_patch: '应用补丁',
  answer: '回答 Agent 提问',
  approve: '批准工具调用',
  buildCachePrune: '清理构建缓存',
  cancel: '取消运行',
  chmod: '修改权限',
  connect: '连接',
  conversationCreate: '创建对话',
  conversationDelete: '删除对话',
  conversationUpdate: '修改对话标题',
  composeCreate: '创建编排项目',
  composeDown: '下线编排项目',
  composeRestart: '重启编排项目',
  composeStop: '停止编排项目',
  composeUp: '启动编排项目',
  containerBatchStart: '批量启动容器',
  containerBatchStop: '批量停止容器',
  containerCreate: '创建容器',
  containerPause: '暂停容器',
  containerRecreate: '重建容器',
  containerRemove: '删除容器',
  containerRemoveStopped: '删除已停止容器',
  containerRename: '重命名容器',
  containerRestart: '重启容器',
  containerStart: '启动容器',
  containerStop: '停止容器',
  containerUnpause: '恢复容器',
  copy: '复制',
  create: '创建',
  createTunnel: '创建代理',
  launchChrome: '启动 Chrome',
  delete: '删除',
  stopTunnel: '停止代理',
  disconnect: '断开连接',
  daemonReload: '重载 systemd 配置',
  serviceAction: '服务控制',
  updateUnitFile: '修改 Unit 配置',
  toggle: '切换防火墙状态',
  ruleAdd: '新增防火墙规则',
  ruleDelete: '删除防火墙规则',
  cron_create: '创建定时任务',
  cron_delete: '删除定时任务',
  cron_list: '查看定时任务',
  cron_update: '更新定时任务',
  directory_list: '浏览目录',
  exec: '执行命令',
  file_delete: '删除文件',
  file_read: '读取文件',
  file_write: '写入文件',
  extract: '解压',
  imageImport: '导入镜像',
  imagePrune: '清理镜像',
  imagePull: '拉取镜像',
  imageRemove: '删除镜像',
  imageTag: '镜像打标',
  kill: '结束进程',
  mkdir: '新建目录',
  operation_log_list: '查看操作记录',
  process_kill: '结束进程',
  process_list: '读取进程列表',
  networkConnect: '连接网络',
  networkCreate: '创建网络',
  networkDisconnect: '断开网络',
  networkPrune: '清理网络',
  networkRemove: '删除网络',
  patch: '应用补丁',
  read: '读取文件',
  rename: '重命名',
  reject: '拒绝工具调用',
  run: '运行 Agent',
  settingsTest: '测试模型设置',
  settingsUpdate: '更新模型设置',
  shell_execute: '执行远程命令',
  system_status: '读取系统状态',
  start: '启动',
  stop: '停止',
  testConnect: '测试连接',
  update: '更新',
  upload: '上传',
  volumeCreate: '创建卷',
  volumePrune: '清理卷',
  volumeRemove: '删除卷',
  write: '写入文件',
}

function openPreview(title: string, content: string) {
  previewTitle.value = title
  previewContent.value = content
  previewVisible.value = true
}

function renderPreviewCell(title: string, value?: string | null) {
  if (!value) {
    return '-'
  }

  return h(
    'span',
    {
      class: 'operation-log-preview-cell',
      title: '点击查看详情',
      onClick: () => openPreview(title, value),
    },
    value,
  )
}

function renderSingleLineCell(value: string) {
  return h(
    'span',
    {
      class: 'operation-log-single-line-cell',
      title: value,
    },
    value,
  )
}

const columns: DataTableColumns<OperationLogItem> = [
  {
    title: '时间',
    key: 'createdAt',
    width: 150,
    render: (row) => formatTime(row.createdAt),
  },
  {
    title: '模块',
    key: 'category',
    width: 110,
    render: (row) => categoryLabels[row.category] ?? row.category,
  },
  {
    title: '操作',
    key: 'action',
    width: 150,
    render: (row) => renderSingleLineCell(actionLabels[row.action] ?? row.action),
  },
  {
    title: '目标',
    key: 'target',
    ellipsis: true,
    render: (row) => renderPreviewCell('目标详情', row.target),
  },
  {
    title: '状态',
    key: 'status',
    width: 90,
    render: (row) =>
      h(
        NTag,
        { size: 'small', type: row.status === 'success' ? 'success' : 'error' },
        { default: () => (row.status === 'success' ? '成功' : '失败') },
      ),
  },
  {
    title: '错误',
    key: 'errorMessage',
    ellipsis: true,
    render: (row) => renderPreviewCell('错误详情', row.errorMessage),
  },
]

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    month: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp))
}

async function loadLogs() {
  loading.value = true
  try {
    logs.value = await operationLogApi.list({
      category: category.value || undefined,
      limit: 200,
      status: status.value || undefined,
    })
  } finally {
    loading.value = false
  }
}

function clearLogs() {
  const dialog = getUiApi().dialog.warning({
    title: '清空操作记录',
    content: '确认清空当前全部操作记录？',
    positiveText: '清空',
    negativeText: '取消',
    onPositiveClick: async () => {
      dialog.loading = true
      try {
        await operationLogApi.clear()
        await loadLogs()
      } finally {
        dialog.loading = false
      }
    },
  })
}

onMounted(() => {
  void loadLogs()
})
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col gap-[14px] p-[18px]"
    :class="settingsStore.isDark ? 'text-[#e2e8f0]' : 'text-[#0f172a]'"
  >
    <div class="flex flex-wrap items-center justify-between gap-[12px]">
      <div>
        <div class="text-[18px] font-700">操作记录</div>
      </div>
      <div class="flex flex-wrap items-center gap-[8px]">
        <NSelect
          v-model:value="category"
          class="w-[132px]"
          size="small"
          :options="categoryOptions"
          @update:value="loadLogs"
        />
        <NSelect
          v-model:value="status"
          class="w-[116px]"
          size="small"
          :options="statusOptions"
          @update:value="loadLogs"
        />
        <NButton size="small" secondary :loading="loading" @click="loadLogs">
          <template #icon>
            <NIcon :size="15">
              <Renew />
            </NIcon>
          </template>
          刷新
        </NButton>
        <NButton
          size="small"
          tertiary
          type="error"
          :disabled="logs.length === 0"
          @click="clearLogs"
        >
          <template #icon>
            <NIcon :size="15">
              <TrashCan />
            </NIcon>
          </template>
          清空
        </NButton>
      </div>
    </div>

    <NDataTable
      class="min-h-0 flex-1"
      :columns="columns"
      :data="logs"
      :loading="loading"
      :pagination="{ pageSize: 20 }"
      :row-key="(row: OperationLogItem) => row.id"
      flex-height
      size="small"
    />

    <NModal
      v-model:show="previewVisible"
      preset="card"
      :title="previewTitle"
      style="width: min(720px, calc(100vw - 32px))"
    >
      <pre class="operation-log-preview-content">{{ previewContent }}</pre>
    </NModal>
  </div>
</template>

<style scoped>
:deep(.operation-log-preview-cell) {
  display: block;
  width: 100%;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

:deep(.operation-log-single-line-cell) {
  display: block;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.operation-log-preview-cell:hover) {
  color: var(--n-text-color-hover);
  text-decoration: underline;
}

:deep(.operation-log-preview-content) {
  max-height: 60vh;
  margin: 0;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
}
</style>
