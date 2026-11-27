import { resolveSafeRedirect } from '~/composables/useAuth'

export default defineNuxtRouteMiddleware(async (to) => {
  const { ready, fetch: fetchSession, loggedIn } = useUserSession()
  if (!ready.value) {
    await fetchSession()
  }
  if (loggedIn.value) {
    return navigateTo(resolveSafeRedirect(to.query.redirect))
  }
})
