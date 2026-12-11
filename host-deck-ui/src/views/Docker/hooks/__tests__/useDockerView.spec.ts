import { describe, expect, it, vi } from 'vitest'

const {
  appendOutput,
  composeProjectActionStream,
  createTask,
  listContainers,
  messageWarning,
  openWindow,
  runTask,
  settingsStore,
  warning,
} = vi.hoisted(() => ({
  appendOutput: vi.fn(),
  composeProjectActionStream: vi.fn(),
  createTask: vi.fn(),
  listContainers: vi.fn(),
  messageWarning: vi.fn(),
  openWindow: vi.fn(),
  runTask: vi.fn(),
  settingsStore: { customEgressIp: '' },
  warning: vi.fn(),
}))

vi.mock('@/api/docker', () => ({ dockerApi: { composeProjectActionStream, listContainers } }))
vi.mock('@/lib/ui', () => ({
  getUiApi: () => ({
    dialog: { warning },
    message: { error: vi.fn(), success: vi.fn(), warning: messageWarning },
  }),
}))
vi.mock('@/stores/desktop', () => ({ useDesktopStore: () => ({ openWindow }) }))
vi.mock('@/stores/docker-output', () => ({
  useDockerOutputStore: () => ({ createTask, runTask }),
}))
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settingsStore }))
vi.mock('@/stores/ssh', () => ({
  useSshStore: () => ({ connectionId: 'conn-1', host: 'host.example', username: 'deploy' }),
}))
vi.mock('@/stores/upload-center', () => ({ useUploadCenterStore: () => ({}) }))

import { useDockerView } from '../useDockerView'

describe('useDockerView dangerous actions', () => {
  it('requires an explicit confirmation before removing a container', () => {
    warning.mockReset()
    warning.mockReturnValue({ loading: false })
    const controller = useDockerView({ connectionId: 'conn-1', host: 'host.example' })

    controller.confirmContainerAction(
      {
        createdAt: '',
        id: 'container-1',
        image: 'nginx:latest',
        name: 'web',
        networks: [],
        ports: [],
        state: 'running',
        status: 'Up',
      },
      'remove',
    )

    expect(warning).toHaveBeenCalledWith(
      expect.objectContaining({
        content: '确认删除容器 web？',
        negativeText: '取消',
        positiveText: '删除',
        title: '删除容器',
      }),
    )
  })

  it('opens the existing SSH terminal for a running container', async () => {
    openWindow.mockReset()
    const controller = useDockerView({
      connectionId: 'conn-1',
      host: 'host.example',
      username: 'deploy',
      windowId: 'docker-window',
    })

    await controller.enterShell({
      createdAt: '',
      id: 'container-1',
      image: 'nginx:latest',
      name: 'web',
      networks: [],
      ports: [],
      state: 'running',
      status: 'Up',
    })

    expect(openWindow).toHaveBeenCalledWith(
      'terminal',
      {
        connectionId: 'conn-1',
        host: 'host.example',
        startupCommand: 'docker exec -it container-1 bash || docker exec -it container-1 sh',
        title: '容器终端 · web',
        username: 'deploy',
      },
      {
        maximizable: false,
        parentId: 'docker-window',
        resizable: false,
      },
    )
  })

  it('opens the container form in edit mode for a stopped container', () => {
    openWindow.mockReset()
    const controller = useDockerView({
      connectionId: 'conn-1',
      host: 'host.example',
      username: 'deploy',
      windowId: 'docker-window',
    })

    controller.openEditContainer({
      createdAt: '',
      id: 'container-1',
      image: 'nginx:latest',
      name: 'web',
      networks: [],
      ports: [],
      state: 'exited',
      status: 'Exited',
    })

    expect(openWindow).toHaveBeenCalledWith(
      'docker-create-container',
      {
        connectionId: 'conn-1',
        containerId: 'container-1',
        host: 'host.example',
        title: '编辑容器 · web',
        username: 'deploy',
      },
      {
        maximizable: false,
        parentId: 'docker-window',
        resizable: false,
      },
    )
  })
})

describe('useDockerView container filters', () => {
  it('loads containers by compose project and exposes all project options', async () => {
    listContainers.mockReset()
    listContainers.mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 8,
      total: 0,
      totalPages: 0,
      summary: {
        total: 3,
        running: 2,
        stopped: 1,
        composeProjects: ['infra', 'website'],
      },
    })
    const controller = useDockerView({ connectionId: 'conn-1', host: 'host.example' })

    controller.setContainerComposeProjectFilter('website')

    await vi.waitFor(() => {
      expect(listContainers).toHaveBeenCalledWith('conn-1', {
        composeProject: 'website',
        keyword: undefined,
        page: 1,
        pageSize: 8,
        status: 'all',
      })
    })
    expect(controller.containerComposeProjectOptions.value).toEqual([
      { label: '全部编排', value: '' },
      { label: 'infra', value: 'infra' },
      { label: 'website', value: 'website' },
    ])
  })

  it('switches to containers tab and filters by the clicked compose project', async () => {
    listContainers.mockReset()
    listContainers.mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 8,
      total: 0,
      totalPages: 0,
      summary: {
        total: 2,
        running: 1,
        stopped: 1,
        composeProjects: ['infra'],
      },
    })
    const controller = useDockerView({ connectionId: 'conn-1', host: 'host.example' })
    controller.activeTab.value = 'compose'
    controller.containerStatusFilter.value = 'running'
    controller.containerSearchKeyword.value = 'nginx'
    await vi.waitFor(() => {
      expect(listContainers).toHaveBeenCalledTimes(1)
    })
    listContainers.mockClear()

    controller.openComposeContainers({
      configFiles: '/srv/website/compose.yml',
      name: 'website',
      status: 'running(2)',
      workingDir: '/srv/website',
    })

    expect(controller.activeTab.value).toBe('containers')
    expect(controller.containerComposeProjectFilter.value).toBe('website')
    expect(controller.containerStatusFilter.value).toBe('all')
    expect(controller.containerSearchKeyword.value).toBe('')

    await vi.waitFor(() => {
      expect(listContainers).toHaveBeenCalledTimes(1)
      expect(listContainers).toHaveBeenCalledWith('conn-1', {
        composeProject: 'website',
        keyword: undefined,
        page: 1,
        pageSize: 8,
        status: 'all',
      })
    })
    expect(controller.containerComposeProjectOptions.value).toEqual([
      { label: '全部编排', value: '' },
      { label: 'website', value: 'website' },
      { label: 'infra', value: 'infra' },
    ])
  })
})

describe('useDockerView container windows', () => {
  const container = {
    createdAt: '',
    id: 'container-1',
    image: 'nginx:latest',
    name: 'web',
    networks: [],
    ports: [],
    state: 'running',
    status: 'Up',
  }

  it('opens a child log window', () => {
    openWindow.mockReset()
    const controller = useDockerView({ connectionId: 'conn-1', windowId: 'docker-window' })

    controller.viewLogs(container)

    expect(openWindow).toHaveBeenCalledWith(
      'docker-container-logs',
      {
        connectionId: 'conn-1',
        containerId: 'container-1',
        containerName: 'web',
        title: '容器日志 · web',
      },
      {
        maximizable: false,
        parentId: 'docker-window',
        resizable: false,
      },
    )
  })

  it('opens a child resource monitoring window', () => {
    openWindow.mockReset()
    const controller = useDockerView({ connectionId: 'conn-1', windowId: 'docker-window' })
    controller.viewStats(container)

    expect(openWindow).toHaveBeenCalledWith(
      'docker-container-stats',
      {
        connectionId: 'conn-1',
        containerId: 'container-1',
        containerName: 'web',
        title: '资源监控 · web',
      },
      {
        maximizable: false,
        parentId: 'docker-window',
        resizable: false,
      },
    )
  })

  it('opens a child image pull window', () => {
    openWindow.mockReset()
    const controller = useDockerView({ connectionId: 'conn-1', windowId: 'docker-window' })

    controller.openPullImageDialog()

    expect(openWindow).toHaveBeenCalledWith(
      'docker-image-pull',
      {
        connectionId: 'conn-1',
        title: '拉取镜像',
      },
      {
        maximizable: false,
        parentId: 'docker-window',
        resizable: false,
      },
    )
  })
})

describe('useDockerView compose windows', () => {
  it('starts compose in the streaming window and closes confirmation immediately', async () => {
    appendOutput.mockReset()
    composeProjectActionStream.mockReset()
    createTask.mockReset()
    openWindow.mockReset()
    runTask.mockReset()
    warning.mockReset()
    createTask.mockReturnValue('task-1')
    runTask.mockImplementation(async (_taskId, runner) =>
      runner({ append: appendOutput, signal: new AbortController().signal }),
    )
    composeProjectActionStream.mockImplementation(
      async (_connectionId, action, _payload, onEvent) => {
        onEvent({ event: 'phase', data: { phase: 'execute', message: '正在启动 Compose 项目' } })
        onEvent({ event: 'stdout', data: { text: 'started\n' } })
        onEvent({ event: 'done', data: { success: true, action } })
        return { success: true, action }
      },
    )
    warning.mockReturnValue({ loading: false })
    const controller = useDockerView({ connectionId: 'conn-1', windowId: 'docker-window' })
    const project = {
      configFiles: '/opt/website/compose.yml',
      name: 'website',
      status: 'running',
      workingDir: '/opt/website',
    }

    controller.confirmComposeProjectAction(project, 'up')
    const confirmationResult = warning.mock.calls[0][0].onPositiveClick()

    expect(confirmationResult).toBeUndefined()
    expect(createTask).toHaveBeenCalledWith('conn-1', '启动编排 · website')
    expect(openWindow).toHaveBeenCalledWith(
      'docker-output',
      { taskId: 'task-1', title: '启动编排 · website' },
      { maximizable: false, parentId: 'docker-window', resizable: false },
    )
    await vi.waitFor(() => {
      expect(composeProjectActionStream).toHaveBeenCalledWith(
        'conn-1',
        'up',
        {
          configFiles: ['/opt/website/compose.yml'],
          projectName: 'website',
          workingDir: '/opt/website',
        },
        expect.any(Function),
        expect.any(AbortSignal),
      )
    })
    expect(appendOutput).toHaveBeenNthCalledWith(1, '> 正在启动 Compose 项目\n')
    expect(appendOutput).toHaveBeenNthCalledWith(2, 'started\n')
  })

  it('opens the compose working directory in files', () => {
    openWindow.mockReset()
    const controller = useDockerView({
      connectionId: 'conn-1',
      host: 'host.example',
      username: 'deploy',
    })

    controller.openComposeConfigDirectory({
      configFiles: '/opt/website/compose.yml',
      name: 'website',
      status: 'running',
      workingDir: '/opt/website',
    })

    expect(openWindow).toHaveBeenCalledWith('files', {
      connectionId: 'conn-1',
      host: 'host.example',
      path: '/opt/website',
      title: '配置目录 · website',
      username: 'deploy',
    })
  })

  it('derives the directory from the first compose config file', () => {
    openWindow.mockReset()
    const controller = useDockerView({ connectionId: 'conn-1' })

    controller.openComposeConfigDirectory({
      configFiles: '/srv/app/compose.yml, /srv/app/override.yml',
      name: 'app',
      status: 'running',
      workingDir: '',
    })

    expect(openWindow).toHaveBeenCalledWith('files', expect.objectContaining({ path: '/srv/app' }))
  })
})

describe('useDockerView volume directory', () => {
  it('opens the volume mountpoint in files', () => {
    openWindow.mockReset()
    const controller = useDockerView({
      connectionId: 'conn-1',
      host: 'host.example',
      username: 'deploy',
    })

    controller.openVolumeDirectory({
      driver: 'local',
      mountpoint: '/var/lib/docker/volumes/app-data/_data',
      name: 'app-data',
      refCount: 0,
      scope: 'local',
    })

    expect(openWindow).toHaveBeenCalledWith('files', {
      connectionId: 'conn-1',
      host: 'host.example',
      path: '/var/lib/docker/volumes/app-data/_data',
      title: '存储卷目录 · app-data',
      username: 'deploy',
    })
  })

  it('warns instead of opening files when the mountpoint is empty', () => {
    openWindow.mockReset()
    messageWarning.mockReset()
    const controller = useDockerView({ connectionId: 'conn-1' })

    controller.openVolumeDirectory({
      driver: 'local',
      mountpoint: '   ',
      name: 'orphan',
      refCount: 0,
      scope: 'local',
    })

    expect(openWindow).not.toHaveBeenCalled()
    expect(messageWarning).toHaveBeenCalledWith('该存储卷缺少挂载点路径，无法打开目录。')
  })

  it('uses custom egress IP for container port URLs when configured', () => {
    const controller = useDockerView({ connectionId: 'conn-1', host: '10.0.0.5' })

    settingsStore.customEgressIp = ''
    expect(controller.getContainerPortUrl('0.0.0.0:8080->80/tcp')).toBe('http://10.0.0.5:8080')

    settingsStore.customEgressIp = '203.0.113.10'
    expect(controller.getContainerPortUrl('0.0.0.0:8080->80/tcp')).toBe('http://203.0.113.10:8080')

    settingsStore.customEgressIp = ''
  })
})
