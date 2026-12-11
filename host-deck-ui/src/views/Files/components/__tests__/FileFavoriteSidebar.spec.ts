import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import FileFavoriteSidebar from '../FileFavoriteSidebar.vue'

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ isDark: false }),
}))

const DirectoryTreeStub = defineComponent({
  name: 'FileDirectoryTree',
  emits: ['navigate'],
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
          emits: ['click'],
          template: '<button @click="$emit(\'click\', $event)"><slot /></button>',
        }),
        NIcon: defineComponent({ template: '<span><slot /></span>' }),
        NTooltip: defineComponent({ template: '<div><slot name="trigger" /><slot /></div>' }),
      },
    },
  })
}

describe('FileFavoriteSidebar', () => {
  it('renders quick entries, favorites, and directory tree together in collapsible groups', async () => {
    const wrapper = createWrapper()

    expect(wrapper.text()).toContain('主目录')
    expect(wrapper.text()).toContain('根目录')
    expect(wrapper.text()).toContain('log')
    expect(wrapper.find('[data-testid="directory-tree"]').exists()).toBe(true)
    expect(wrapper.get('img[aria-hidden="true"]').attributes('src')).toBeTruthy()

    const treeToggle = wrapper
      .findAll('button')
      .find((button) => button.text().includes('目录树'))
    await treeToggle?.trigger('click')
    expect(wrapper.find('[data-testid="directory-tree"]').exists()).toBe(false)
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
