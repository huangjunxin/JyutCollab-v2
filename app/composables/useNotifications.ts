/**
 * 通知系統 Composable
 */

export type NotificationType = 'review_approved' | 'review_rejected' | 'draft_reminder' | 'system'

export interface Notification {
  id: string
  userId: string
  type: NotificationType
  title: string
  message: string
  actionUrl?: string
  isRead: boolean
  metadata?: {
    entryId?: string
    headword?: string
    dialect?: string
    reviewNotes?: string
    reviewedBy?: string
  }
  createdAt: string
}

export interface NotificationListResponse {
  data: Notification[]
  pagination: {
    page: number
    perPage: number
    total: number
    totalPages: number
  }
  unreadCount: number
}

let activeFetchController: AbortController | null = null
let activeFetchSeq = 0

export const useNotifications = () => {
  const notifications = useState<Notification[]>('notifications:list', () => [])
  const unreadCount = useState<number>('notifications:unread-count', () => 0)
  const totalCount = useState<number>('notifications:total-count', () => 0)
  const currentPage = useState<number>('notifications:page', () => 1)
  const loading = useState<boolean>('notifications:loading', () => false)
  const error = useState<string | null>('notifications:error', () => null)

  const { isAuthenticated } = useAuth()
  const toast = useToast()

  function clearNotifications() {
    if (activeFetchController) {
      activeFetchController.abort()
      activeFetchController = null
    }
    activeFetchSeq++
    notifications.value = []
    unreadCount.value = 0
    totalCount.value = 0
    currentPage.value = 1
    loading.value = false
    error.value = null
  }

  async function fetchNotifications(page: number = 1, perPage: number = 20, unreadOnly: boolean = false) {
    if (!isAuthenticated.value) {
      clearNotifications()
      return
    }

    if (activeFetchController) {
      activeFetchController.abort()
    }
    const controller = new AbortController()
    activeFetchController = controller
    const seq = ++activeFetchSeq

    loading.value = true
    error.value = null

    try {
      const result = await $fetch<NotificationListResponse>('/api/notifications', {
        query: { page, perPage, unreadOnly },
        signal: controller.signal
      })
      if (seq !== activeFetchSeq) return
      notifications.value = page > 1 ? [...notifications.value, ...result.data] : result.data
      unreadCount.value = result.unreadCount
      totalCount.value = result.pagination.total
      currentPage.value = result.pagination.page
    } catch (e: any) {
      if (e?.name === 'AbortError' || controller.signal.aborted || seq !== activeFetchSeq) return
      error.value = e?.data?.message || e?.message || '獲取通知失敗'
    } finally {
      if (seq === activeFetchSeq) {
        loading.value = false
        if (activeFetchController === controller) {
          activeFetchController = null
        }
      }
    }
  }

  async function markAsRead(notificationId: string) {
    if (!isAuthenticated.value) return

    try {
      const result = await $fetch<{ success: boolean; unreadCount: number }>(`/api/notifications/${notificationId}/read`, {
        method: 'PUT'
      })
      unreadCount.value = result.unreadCount

      const notification = notifications.value.find(n => n.id === notificationId)
      if (notification) {
        notification.isRead = true
      }
    } catch (e: any) {
      toast.add({
        title: '標記已讀失敗',
        description: e?.data?.message || e?.message || '請稍後重試',
        color: 'error'
      })
    }
  }

  async function markAllAsRead() {
    if (!isAuthenticated.value) return

    try {
      await $fetch('/api/notifications/read-all', {
        method: 'PUT'
      })
      unreadCount.value = 0
      notifications.value.forEach(n => { n.isRead = true })
    } catch (e: any) {
      toast.add({
        title: '標記全部已讀失敗',
        description: e?.data?.message || e?.message || '請稍後重試',
        color: 'error'
      })
    }
  }

  function getNotificationIcon(type: NotificationType): string {
    const icons: Record<NotificationType, string> = {
      review_approved: 'i-heroicons-check-circle',
      review_rejected: 'i-heroicons-x-circle',
      draft_reminder: 'i-heroicons-document',
      system: 'i-heroicons-megaphone'
    }
    return icons[type] || 'i-heroicons-bell'
  }

  function getNotificationColor(type: NotificationType): string {
    const colors: Record<NotificationType, string> = {
      review_approved: 'text-green-500',
      review_rejected: 'text-red-500',
      draft_reminder: 'text-amber-500',
      system: 'text-blue-500'
    }
    return colors[type] || 'text-gray-500'
  }

  return {
    notifications,
    unreadCount,
    totalCount,
    currentPage,
    loading,
    error,
    fetchNotifications,
    clearNotifications,
    markAsRead,
    markAllAsRead,
    getNotificationIcon,
    getNotificationColor
  }
}
