import { mount } from '@vue/test-utils'
import { NButton, NIcon, NInput, NPopover, NScrollbar, NTooltip } from 'naive-ui'
import { expect, it, vi } from 'vitest'
import FileNavigationToolbar from '../FileNavigationToolbar.vue'

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ isDark: true }),
}))

it('renders breadcrumbs, emits navigation events, and toggles sidebar', async () => {
  const wrapper = mount(FileNavigationToolbar, {
    props: {
      breadcrumbs: [
        { label: '根目录', path: '/' },
        { label: 'var', path: '/var' },
        { label: 'log', path: '/var/log' },
      ],
      canGoBack: true,
      canGoForward: false,
      currentPathInput: '/var/log',
      editingPath: false,
      favoritePaths: ['/var/log'],
      isCurrentPathFavorite: true,
      isCurrentPathPinned: false,
      search: '',
      sidebarVisible: true,
    },
    global: { components: { NButton, NIcon, NInput, NPopover, NScrollbar, NTooltip } },
  })

  await wrapper.get('button[aria-label="收起侧栏"]').trigger('click')
  expect(wrapper.emitted('toggleSidebar')).toEqual([[]])

  await wrapper.get('button[aria-label="返回"]').trigger('click')
  expect(wrapper.emitted('navigateBack')).toEqual([[]])

  const varButton = wrapper.findAll('button').find((button) => button.text() === 'var')
  expect(varButton).toBeTruthy()
  await varButton!.trigger('click')
  expect(wrapper.emitted('navigate')).toEqual([['/var']])

  await wrapper.get('button[aria-label="编辑路径"]').trigger('click')
  expect(wrapper.emitted('startEditing')).toEqual([[]])
})
