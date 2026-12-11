import { flushPromises, shallowMount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import type { DockerViewController } from '../useDockerView'
import DockerContainersTab from '../../components/DockerContainersTab.vue'

const { list, settingsStore } = vi.hoisted(() => ({
  list: vi.fn(),
  settingsStore: { customEgressIp: '' },
}))
vi.mock('@/api/port-forward', () => ({ portForwardApi: { list } }))
vi.mock('@/lib/ui', () => ({ getUiApi: () => ({ message: { error: vi.fn() } }) }))
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settingsStore }))

const Dropdown = defineComponent({
  name: 'NDropdown', props: ['options'], emits: ['select'], template: '<div><slot /></div>',
})
const Slot = defineComponent({ template: '<div><slot /></div>' })
const wrappers: Array<{ unmount(): void }> = []
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  settingsStore.customEgressIp = ''
  vi.resetAllMocks()
})

function mountTab(ports = ['0.0.0.0:5099->5099/tcp']) {
  const container = { id: 'web', name: 'web', state: 'running', status: 'Up', ports, networks: [] }
  const controller = {
    containers: [container], containerTotal: 1, containerPagination: {},
    getContainerPortUrl: () => 'http://host:5099', isContainerPortPinned: () => false,
    formatTime: () => '',
  } as unknown as DockerViewController
  const Modal = defineComponent({
    name: 'NModal', props: ['show'], template: '<div><slot /><slot name="action" /></div>',
  })
  const view = shallowMount(DockerContainersTab, { props: { controller }, global: { stubs: {
    NDropdown: Dropdown, NTooltip: { template: '<div><slot name="trigger" /></div>' },
    NModal: Modal,
    NSpace: Slot, NButton: Slot, NTag: Slot, NSwitch: true, NPagination: true,
    NEmpty: true, NInput: true, NSelect: true, NIcon: true,
  } } })
  wrappers.push(view)
  const portDropdown = view.findAllComponents(Dropdown).find((item) =>
    item.props('options')?.some((option: { key: string }) => option.key.startsWith('port:')),
  )!
  const options = () => view.findAllComponents(Dropdown).flatMap((item) => item.props('options') ?? []) as Array<{ key: string; label: string; disabled?: boolean }>
  return { view, portDropdown, modal: view.findComponent(Modal), options }
}

function mountMenu() {
  const mounted = mountTab()
  mounted.portDropdown.vm.$emit('select', 'port:0.0.0.0:5099->5099/tcp')
  return mounted
}

describe('Docker port menu loads saved forwards when opened', () => {
  it('shows open forward immediately for a saved running rule', async () => {
    list.mockResolvedValue([{ protocol: 'http', remoteHost: '127.0.0.1', remotePort: 5099, status: 'running', accessPath: '/port-forward/12/' }])
    const { view, options } = mountMenu()
    await flushPromises()
    expect(list).toHaveBeenCalledOnce()
    expect(options().find((option) => option.key === 'open-forward')?.label).toBe('打开转发')
    expect(options().some((option) => option.key === 'create-forward')).toBe(false)
    expect(view.text()).toContain('/port-forward/12/')
  })

  it('uses custom egress IP for forwarded HTTP URL when configured', async () => {
    settingsStore.customEgressIp = '203.0.113.10'
    list.mockResolvedValue([{ protocol: 'http', remoteHost: '127.0.0.1', remotePort: 5099, status: 'running', accessPath: '/port-forward/12/' }])
    const { view } = mountMenu()
    await flushPromises()
    expect(view.text()).toContain('http://203.0.113.10')
    expect(view.text()).toContain('/port-forward/12/')
  })

  it('offers starting an existing stopped rule', async () => {
    list.mockResolvedValue([{ protocol: 'http', remoteHost: '127.0.0.1', remotePort: 5099, status: 'stopped' }])
    const { options } = mountMenu()
    await flushPromises()
    expect(options().find((option) => option.key === 'create-forward')?.label).toBe('启动 HTTP 转发')
  })

  it('only offers creation after the list confirms there is no match', async () => {
    let resolve!: (rules: unknown[]) => void
    list.mockReturnValue(new Promise((done) => { resolve = done }))
    const { options } = mountMenu()
    await flushPromises()
    expect(options().find((option) => option.key === 'create-forward')).toMatchObject({ label: '正在检查转发', disabled: true })
    resolve([])
    await flushPromises()
    expect(options().find((option) => option.key === 'create-forward')).toMatchObject({ label: '创建 HTTP 转发', disabled: false })
  })

  it('disables unmapped ports in the dropdown and ignores selecting them', async () => {
    const { portDropdown, modal } = mountTab([
      '5554/tcp',
      '127.0.0.1:15555->5555/tcp',
      '8554/tcp',
    ])
    expect(portDropdown.props('options')).toEqual([
      { key: 'port:5554/tcp', label: '5554/tcp', disabled: true },
      { key: 'port:127.0.0.1:15555->5555/tcp', label: '127.0.0.1:15555->5555/tcp', disabled: false },
      { key: 'port:8554/tcp', label: '8554/tcp', disabled: true },
    ])

    portDropdown.vm.$emit('select', 'port:5554/tcp')
    await flushPromises()
    expect(modal.props('show')).toBe(false)
    expect(list).not.toHaveBeenCalled()
  })
})
