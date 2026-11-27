import { useAuth } from '../composables/useAuth'

export default defineNuxtRouteMiddleware(async (to) => {
  const { ready, initAuth, refreshUser, isAuthenticated, canReview } = useAuth()
  if (!ready.value) {
    await initAuth()
  }

  if (!isAuthenticated.value) {
    return navigateTo(`/login?redirect=${encodeURIComponent(to.fullPath)}`)
  }

  await refreshUser()
  if (!isAuthenticated.value) {
    return navigateTo(`/login?redirect=${encodeURIComponent(to.fullPath)}`)
  }

  if (!canReview.value) {
    return navigateTo('/entries')
  }
})
