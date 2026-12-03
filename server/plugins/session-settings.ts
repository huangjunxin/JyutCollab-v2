export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV === 'production' && !import.meta.prerender) {
    const { session } = useRuntimeConfig()
    if (session.password.length < 32) {
      throw new Error('NUXT_SESSION_PASSWORD 須至少有 32 個字元')
    }
  }
})
