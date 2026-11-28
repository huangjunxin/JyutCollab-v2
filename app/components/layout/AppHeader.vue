<template>
  <header class="sticky top-0 z-50 border-b border-[var(--jc-border)] bg-white/80 backdrop-blur-md dark:border-[var(--jc-dark-border)] dark:bg-slate-900/80">
    <div class="w-full px-4 sm:px-6 lg:px-8">
      <div class="flex justify-between items-center h-14 sm:h-16 gap-2">
        <div class="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
          <UButton
            ref="mobileNavTriggerRef"
            color="neutral"
            variant="ghost"
            icon="i-heroicons-bars-3"
            square
            class="md:hidden shrink-0"
            aria-label="開啟導航"
            :aria-expanded="mobileNavOpen"
            @click="openMobileNav"
          />

          <NuxtLink to="/" class="flex items-center gap-2 sm:gap-3 group shrink-0">
            <div class="w-8 h-8 sm:w-10 sm:h-10 aspect-square flex items-center justify-center bg-[var(--jc-accent-surface)] text-white shadow-[var(--jc-shadow-hard)] transition-transform group-hover:-translate-x-0.5 group-hover:-translate-y-0.5 shrink-0">
              <UIcon name="i-heroicons-book-open" class="w-5 h-5 sm:w-6 sm:h-6 text-white" />
            </div>
            <div class="hidden sm:flex flex-col">
              <span class="jc-serif text-xl font-bold text-[var(--jc-accent)]">JyutCollab</span>
              <span class="text-xs text-[var(--jc-muted)] dark:text-slate-400 -mt-1">粵語詞條協作平台</span>
            </div>
          </NuxtLink>
        </div>

        <nav class="hidden md:flex flex-1 items-center gap-0.5 lg:gap-1 whitespace-nowrap min-w-0 overflow-x-auto fj-nav-scroll">
          <UButton
            to="/"
            variant="ghost"
            color="neutral"
            icon="i-heroicons-home"
            class="px-2 xl:px-2.5 text-[13px] xl:text-sm shrink-0"
            :class="[$route.path === '/' ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]' : '']"
          >
            首頁
          </UButton>
          <UButton
            to="/docs"
            variant="ghost"
            color="neutral"
            icon="i-heroicons-book-open"
            class="px-2 xl:px-2.5 text-[13px] xl:text-sm shrink-0"
            :class="[$route.path.startsWith('/docs') ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]' : '']"
          >
            使用指南
          </UButton>
          <UButton
            to="/entries"
            variant="ghost"
            color="neutral"
            icon="i-heroicons-document-text"
            class="px-2 xl:px-2.5 text-[13px] xl:text-sm shrink-0"
            :class="[$route.path.startsWith('/entries') ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]' : '']"
          >
            詞條列表
          </UButton>
          <UButton
            v-if="isAuthenticated"
            to="/faanjyut"
            variant="ghost"
            color="neutral"
            icon="i-heroicons-table-cells"
            class="px-2 xl:px-2.5 text-[13px] xl:text-sm shrink-0"
            :class="[$route.path.startsWith('/faanjyut') ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]' : '']"
          >
            泛粵字表
          </UButton>
          <UButton
            v-if="canReview"
            to="/review"
            variant="ghost"
            color="neutral"
            icon="i-heroicons-clipboard-document-check"
            class="px-2 xl:px-2.5 text-[13px] xl:text-sm shrink-0"
            :class="[$route.path === '/review' ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]' : '']"
          >
            審核隊列
          </UButton>
          <UButton
            v-if="isAuthenticated"
            to="/histories"
            variant="ghost"
            color="neutral"
            icon="i-heroicons-clock"
            class="px-2 xl:px-2.5 text-[13px] xl:text-sm shrink-0"
            :class="[$route.path === '/histories' ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]' : '']"
          >
            編輯歷史
          </UButton>
        </nav>

        <!-- Right side icons -->
        <div class="flex items-center gap-1 sm:gap-3 shrink-0">
          <LayoutColorModeButton />

          <!-- Notification Bell -->
          <template v-if="isAuthenticated">
            <div ref="notificationRef" class="relative">
              <UButton
                ref="notificationTriggerRef"
                color="neutral"
                variant="ghost"
                icon="i-heroicons-bell"
                square
                class="relative"
                aria-label="通知"
                aria-haspopup="true"
                :aria-expanded="notificationOpen"
                @click="toggleNotifications"
              >
                <template v-if="unreadCount > 0">
                  <span class="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-xs rounded-full flex items-center justify-center">
                    {{ unreadCount > 9 ? '9+' : unreadCount }}
                  </span>
                </template>
              </UButton>

              <!-- Notification Dropdown -->
              <div
                v-show="notificationOpen"
                class="fixed left-4 right-4 top-[3.75rem] max-h-[calc(100vh-5rem)] overflow-y-auto border border-[var(--jc-border)] bg-white dark:border-[var(--jc-dark-border)] dark:bg-slate-900 shadow-[var(--jc-shadow-hard)] z-50 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-1 sm:w-80 sm:max-w-[calc(100vw-2rem)] sm:max-h-96"
              >
                <div class="sticky top-0 flex items-center justify-between px-3 py-2 border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900">
                  <span class="font-semibold text-gray-900 dark:text-white">通知</span>
                  <button
                    v-if="unreadCount > 0"
                    type="button"
                    class="text-xs text-primary hover:underline"
                    @click="handleMarkAllRead"
                  >
                    全部已讀
                  </button>
                </div>

                <div v-if="notificationsLoading && notifications.length === 0" class="p-4">
                  <USkeleton class="h-12 w-full mb-2" />
                  <USkeleton class="h-12 w-full mb-2" />
                  <USkeleton class="h-12 w-full" />
                </div>

                <div v-else-if="notifications.length === 0" class="p-4 text-center text-gray-500 dark:text-gray-400">
                  暫無通知
                </div>

                <div v-else class="divide-y divide-gray-100 dark:divide-gray-800">
                  <NuxtLink
                    v-for="notification in notifications"
                    :key="notification.id"
                    :to="notification.actionUrl || '#'"
                    class="block p-3 hover:bg-gray-50 dark:hover:bg-gray-800"
                    :class="{ 'bg-[var(--jc-accent-soft)]': !notification.isRead }"
                    @click="handleNotificationClick(notification)"
                  >
                    <div class="flex items-start gap-3">
                      <UIcon
                        :name="getNotificationIcon(notification.type)"
                        :class="['w-5 h-5 shrink-0 mt-0.5', getNotificationColor(notification.type)]"
                      />
                      <div class="flex-1 min-w-0">
                        <p class="text-sm font-medium text-gray-900 dark:text-white truncate">
                          {{ notification.title }}
                        </p>
                        <p class="text-xs text-gray-500 dark:text-gray-400 line-clamp-2">
                          {{ notification.message }}
                        </p>
                        <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">
                          {{ formatNotificationTime(notification.createdAt) }}
                        </p>
                      </div>
                    </div>
                  </NuxtLink>

                  <div v-if="hasMoreNotifications" class="p-2 text-center">
                    <button
                      type="button"
                      class="text-xs text-primary hover:underline disabled:opacity-50"
                      :disabled="notificationsLoading"
                      @click="loadMoreNotifications"
                    >
                      {{ notificationsLoading ? '載入中...' : `載入更多（共 ${totalNotifications} 條）` }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </template>

          <template v-if="isAuthenticated">
            <div ref="userMenuRef" class="relative inline-block">
              <UButton
                ref="userMenuTriggerRef"
                color="neutral"
                variant="ghost"
                class="gap-2"
                aria-label="用戶選單"
                aria-haspopup="true"
                :aria-expanded="userMenuOpen"
                @click="toggleUserMenu"
              >
                <UAvatar
                  :alt="user?.username"
                  size="sm"
                  class="bg-primary text-white font-sans font-bold antialiased [&_span]:font-sans [&_span]:font-bold [&_span]:text-white"
                />
                <span class="hidden sm:inline">{{ user?.username }}</span>
              </UButton>
              <div
                v-show="userMenuOpen"
                class="absolute right-0 top-full mt-1 min-w-[10rem] max-w-[calc(100vw-2rem)] border border-[var(--jc-border)] bg-white dark:border-[var(--jc-dark-border)] dark:bg-slate-900 shadow-[var(--jc-shadow-hard)] py-1 z-50"
                role="menu"
              >
                <div class="px-3 py-2 text-sm text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800" role="presentation">
                  {{ user?.username }}
                </div>
                <NuxtLink
                  to="/profile"
                  class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                  role="menuitem"
                  @click="closeUserMenu()"
                >
                  <UIcon name="i-heroicons-user-circle" class="w-4 h-4" />
                  個人資料
                </NuxtLink>
                <NuxtLink
                  v-if="isAdmin"
                  to="/admin/users"
                  class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                  role="menuitem"
                  @click="closeUserMenu()"
                >
                  <UIcon name="i-heroicons-cog-6-tooth" class="w-4 h-4" />
                  用戶管理
                </NuxtLink>
                <button
                  type="button"
                  class="flex w-full items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                  role="menuitem"
                  @click="handleLogoutClick"
                >
                  <UIcon name="i-heroicons-arrow-right-on-rectangle" class="w-4 h-4" />
                  退出登錄
                </button>
              </div>
            </div>
          </template>
          <!-- AI agent toggle -->
          <template v-if="isAuthenticated">
            <UButton
              variant="ghost"
              size="sm"
              square
              aria-label="JyutCollab AI 助手"
              @click="toggleAgent"
            >
              <UIcon name="i-lucide-sparkles" class="w-5 h-5 text-primary" />
            </UButton>
          </template>

          <template v-else>
            <UButton
              to="/login"
              color="neutral"
              variant="ghost"
            >
              登錄
            </UButton>
            <UButton
              to="/register"
              color="primary"
            >
              註冊
            </UButton>
          </template>
        </div>
      </div>
    </div>
  </header>

  <!-- Mobile Navigation Drawer -->
  <Teleport to="body">
    <Transition name="nav-fade">
      <div
        v-if="mobileNavOpen"
        class="fixed inset-0 z-[70] md:hidden"
        role="dialog"
        aria-modal="true"
        aria-label="導航選單"
      >
        <!-- Backdrop -->
        <div class="absolute inset-0 bg-black/40" @click="closeMobileNav()" />
        <!-- Panel -->
        <Transition name="nav-slide">
          <div
            v-if="mobileNavOpen"
            class="relative w-72 max-w-[80vw] h-full bg-white dark:bg-slate-900 border-r border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-xl flex flex-col overflow-y-auto"
          >
            <div class="flex items-center justify-between p-4 border-b border-gray-100 dark:border-gray-800">
              <span class="jc-serif text-lg font-bold text-[var(--jc-accent)]">JyutCollab</span>
              <UButton
                color="neutral"
                variant="ghost"
                icon="i-heroicons-x-mark"
                square
                size="sm"
                aria-label="關閉導航"
                @click="closeMobileNav(true)"
              />
            </div>

            <nav class="flex-1 p-3 space-y-1">
              <NuxtLink
                v-for="item in mobileNavItems"
                :key="item.to"
                :to="item.to"
                class="flex items-center gap-3 px-3 py-3 text-sm font-medium rounded-lg transition-colors"
                :class="$route.path === item.to || ($route.path.startsWith(item.to) && item.to !== '/')
                  ? 'bg-[var(--jc-accent-soft)] text-[var(--jc-accent)]'
                  : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'"
                @click="closeMobileNav()"
              >
                <UIcon :name="item.icon" class="w-5 h-5 shrink-0" />
                {{ item.label }}
              </NuxtLink>
            </nav>

            <div v-if="user" class="p-4 border-t border-gray-100 dark:border-gray-800">
              <div class="flex items-center gap-3">
                <UAvatar
                  :alt="user.username"
                  size="sm"
                  class="bg-primary text-white font-sans font-bold antialiased [&_span]:font-sans [&_span]:font-bold [&_span]:text-white"
                />
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-medium text-gray-900 dark:text-white truncate">{{ user.displayName || user.username }}</p>
                  <p class="text-xs text-gray-500 dark:text-gray-400 truncate">{{ user.email }}</p>
                </div>
              </div>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { useAuth } from '../../composables/useAuth'
import { useAgentChat } from '../../composables/useAgentChat'
import type { Notification, NotificationType } from '../../composables/useNotifications'

const { user, isAuthenticated, canReview, isAdmin, logout } = useAuth()
const $route = useRoute()
const { open: agentOpen } = useAgentChat()

function toggleAgent() {
  agentOpen.value = !agentOpen.value
}

const mobileNavOpen = ref(false)
const userMenuOpen = ref(false)
const userMenuRef = ref<HTMLElement | null>(null)
const mobileNavTriggerRef = ref<{ $el?: HTMLElement } | null>(null)
const notificationTriggerRef = ref<{ $el?: HTMLElement } | null>(null)
const userMenuTriggerRef = ref<{ $el?: HTMLElement } | null>(null)

function focusElement(target: { $el?: HTMLElement } | null) {
  nextTick(() => {
    target?.$el?.focus?.()
  })
}

function openMobileNav() {
  mobileNavOpen.value = true
}

function closeMobileNav(restoreFocus = false) {
  mobileNavOpen.value = false
  if (restoreFocus) {
    focusElement(mobileNavTriggerRef.value)
  }
}

// Mobile nav items
const mobileNavItems = computed(() => {
  if (!isAuthenticated.value) {
    return [
      { to: '/docs', icon: 'i-heroicons-book-open', label: '使用指南' },
      { to: '/entries', icon: 'i-heroicons-document-text', label: '詞條列表' },
      { to: '/login', icon: 'i-heroicons-arrow-right-on-rectangle', label: '登錄' },
      { to: '/register', icon: 'i-heroicons-user-plus', label: '註冊' }
    ]
  }

  const items = [
    { to: '/', icon: 'i-heroicons-home', label: '首頁' },
    { to: '/docs', icon: 'i-heroicons-book-open', label: '使用指南' },
    { to: '/entries', icon: 'i-heroicons-document-text', label: '詞條列表' },
    { to: '/faanjyut', icon: 'i-heroicons-table-cells', label: '泛粵字表' }
  ]
  if (canReview.value) {
    items.push({ to: '/review', icon: 'i-heroicons-clipboard-document-check', label: '審核隊列' })
  }
  items.push(
    { to: '/histories', icon: 'i-heroicons-clock', label: '編輯歷史' },
    { to: '/profile', icon: 'i-heroicons-user-circle', label: '個人資料' }
  )
  if (isAdmin.value) {
    items.push({ to: '/admin/users', icon: 'i-heroicons-cog-6-tooth', label: '用戶管理' })
  }
  return items
})

// Close mobile nav and menus on route change
watch(() => $route.path, () => {
  mobileNavOpen.value = false
  notificationOpen.value = false
  userMenuOpen.value = false
})

// Notification state
const notificationOpen = ref(false)
const notificationRef = ref<HTMLElement | null>(null)
const {
  notifications,
  unreadCount,
  totalCount: totalNotifications,
  currentPage: notificationPage,
  loading: notificationsLoading,
  fetchNotifications,
  clearNotifications,
  markAsRead,
  markAllAsRead,
  getNotificationIcon: getIcon,
  getNotificationColor: getColor
} = useNotifications()

const hasMoreNotifications = computed(() => notifications.value.length < totalNotifications.value)

let pollInterval: ReturnType<typeof setInterval> | null = null

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval)
    pollInterval = null
  }
}

function startPolling() {
  stopPolling()
  pollInterval = setInterval(() => {
    if (isAuthenticated.value) {
      fetchNotifications()
    }
  }, 60_000)
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && isAuthenticated.value) {
    fetchNotifications()
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (mobileNavOpen.value) {
    closeMobileNav(true)
    return
  }
  if (notificationOpen.value) {
    notificationOpen.value = false
    focusElement(notificationTriggerRef.value)
    return
  }
  if (userMenuOpen.value) {
    closeUserMenu(true)
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  document.addEventListener('keydown', handleKeydown)

  watch(
    [isAuthenticated, () => user.value?.id],
    ([authed]) => {
      if (authed) {
        clearNotifications()
        fetchNotifications()
        startPolling()
      } else {
        stopPolling()
        clearNotifications()
        notificationOpen.value = false
        userMenuOpen.value = false
      }
    },
    { immediate: true }
  )
})

function toggleNotifications() {
  notificationOpen.value = !notificationOpen.value
  if (notificationOpen.value) {
    userMenuOpen.value = false
  }
}

function toggleUserMenu() {
  userMenuOpen.value = !userMenuOpen.value
  if (userMenuOpen.value) {
    notificationOpen.value = false
  }
}

function getNotificationIcon(type: NotificationType): string {
  return getIcon(type)
}

function getNotificationColor(type: NotificationType): string {
  return getColor(type)
}

function formatNotificationTime(dateStr: string): string {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return '剛剛'
  if (diffMins < 60) return `${diffMins} 分鐘前`
  if (diffHours < 24) return `${diffHours} 小時前`
  if (diffDays < 7) return `${diffDays} 天前`

  return date.toLocaleDateString('zh-HK', { month: 'short', day: 'numeric' })
}

async function handleNotificationClick(notification: Notification) {
  if (!notification.isRead) {
    await markAsRead(notification.id)
  }
  notificationOpen.value = false
}

async function handleMarkAllRead() {
  await markAllAsRead()
}

async function loadMoreNotifications() {
  await fetchNotifications(notificationPage.value + 1, 20)
}

function onNotificationClickOutside(event: MouseEvent) {
  if (notificationRef.value && !notificationRef.value.contains(event.target as Node)) {
    notificationOpen.value = false
  }
}

watch(notificationOpen, (open) => {
  if (open) {
    fetchNotifications(1, 20)
    nextTick(() => {
      document.addEventListener('click', onNotificationClickOutside)
    })
  } else {
    document.removeEventListener('click', onNotificationClickOutside)
  }
})

function closeUserMenu(restoreFocus = false) {
  userMenuOpen.value = false
  if (restoreFocus) {
    focusElement(userMenuTriggerRef.value)
  }
}

function onClickOutside(event: MouseEvent) {
  if (userMenuRef.value && !userMenuRef.value.contains(event.target as Node)) {
    closeUserMenu()
  }
}

watch(userMenuOpen, (open) => {
  if (open) {
    nextTick(() => {
      document.addEventListener('click', onClickOutside)
    })
  } else {
    document.removeEventListener('click', onClickOutside)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onClickOutside)
  document.removeEventListener('click', onNotificationClickOutside)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  document.removeEventListener('keydown', handleKeydown)
  stopPolling()
})

async function handleLogoutClick() {
  closeUserMenu()
  await logout()
}
</script>

<style scoped>
.fj-nav-scroll {
  scrollbar-width: none; /* Firefox */
}
.fj-nav-scroll::-webkit-scrollbar {
  display: none; /* WebKit/Blink */
}
.nav-slide-enter-active,
.nav-slide-leave-active {
  transition: transform 0.2s ease;
}
.nav-slide-enter-from,
.nav-slide-leave-to {
  transform: translateX(-100%);
}
.nav-fade-enter-active,
.nav-fade-leave-active {
  transition: opacity 0.2s ease;
}
.nav-fade-enter-from,
.nav-fade-leave-to {
  opacity: 0;
}
</style>
