import { mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FileFavoriteSidebar from '../FileFavoriteSidebar.vue'

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ isDark: false }),
}))

const locateCurrentPath = vi.fn()
const collapseToFirstLevel = vi.fn()
const canCollapseToFirstLevel = ref(true)

const DirectoryTreeStub = defineComponent({
  name: 'FileDirectoryTree',
  emits: ['navigate'],
  setup(_, { expose }) {
    expose({
      canCollapseToFirstLevel,
      collapseToFirstLevel,
      locateCurrentPath,
    })
  },
  template: '<div data-testid="directory-tree" />',
})

function createWrapper() {
  return mount(FileFavoriteSidebar, {
    props: {
      connectionId: 'conn-1',
      currentPath: '/var',
      favoritePaths: ['/var/log'],
      homePath: '/home/alex',
      visible: true,
      width: 252,
    },
    global: {
      stubs: {
        FileDirectoryTree: DirectoryTreeStub,
        NButton: defineComponent({
          props: ['disabled'],
          emits: ['click'],
          template:
            '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot name="icon" /><slot /></button>',
        }),
        NIcon: defineComponent({ template: '<span><slot /></span>' }),
        NTooltip: defineComponent({ template: '<div><slot name="trigger" /><slot /></div>' }),
      },
    },
  })
}

describe('FileFavoriteSidebar', () => {
  beforeEach(() => {
    locateCurrentPath.mockReset()
    collapseToFirstLevel.mockReset()
    canCollapseToFirstLevel.value = true
  })

  it('renders quick entries, favorites, and directory tree together in collapsible groups', async () => {
    const wrapper = createWrapper()

    expect(wrapper.text()).toContain('主目录')
    expect(wrapper.text()).toContain('根目录')
    expect(wrapper.text()).toContain('log')
    expect(wrapper.find('[data-testid="directory-tree"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="定位到当前目录"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="收起一级目录以下的目录"]').exists()).toBe(true)
    expect(wrapper.get('img[aria-hidden="true"]').attributes('src')).toBeTruthy()

    const treeToggle = wrapper
      .findAll('button')
      .find((button) => button.text().includes('目录树'))
    await treeToggle?.trigger('click')
    expect(wrapper.find('[data-testid="directory-tree"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="定位到当前目录"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="收起一级目录以下的目录"]').exists()).toBe(false)
  })

  it('triggers directory tree locate and collapse actions from the header row', async () => {
    const wrapper = createWrapper()

    await wrapper.get('[aria-label="定位到当前目录"]').trigger('click')
    await wrapper.get('[aria-label="收起一级目录以下的目录"]').trigger('click')

    expect(locateCurrentPath).toHaveBeenCalledTimes(1)
    expect(collapseToFirstLevel).toHaveBeenCalledTimes(1)
  })

  it('forwards directory tree and favorite navigation', async () => {
    const wrapper = createWrapper()

    wrapper.findComponent(DirectoryTreeStub).vm.$emit('navigate', '/home')
    const homeButton = wrapper.findAll('button').find((button) => button.text() === '主目录')
    await homeButton?.trigger('click')

    expect(wrapper.emitted('navigate')).toEqual([['/home'], ['/home/alex']])
  })

  it('resizes the sidebar from its right edge within the supported range', async () => {
    const wrapper = createWrapper()
    const separator = wrapper.get('[role="separator"]')

    separator.element.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 252 }),
    )
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 352 }))
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 800 }))
    window.dispatchEvent(new MouseEvent('pointerup'))

    expect(wrapper.emitted('update:width')).toEqual([[352], [480]])
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
  })
})
