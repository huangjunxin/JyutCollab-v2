export type {
  ReferenceHelperType,
  ReferenceHelperProvider,
  ReferenceHelperAction,
  ReferenceHelperEventPayload,
  ReferenceHelperActionPayload
} from '~shared/reference-helpers'
import type {
  ReferenceHelperAction,
  ReferenceHelperActionPayload,
  ReferenceHelperEventPayload
} from '~shared/reference-helpers'

export function useReferenceHelperTracking() {
  async function logReferenceHelperEvent(payload: ReferenceHelperEventPayload): Promise<string | null> {
    try {
      const response = await $fetch<{ success: boolean; data?: { id: string } }>('/api/reference-helpers/events', {
        method: 'POST',
        body: payload
      })
      return response.data?.id || null
    } catch (error) {
      console.warn('Failed to log reference helper event:', error)
      return null
    }
  }

  function logReferenceHelperAction(
    id: string | null | undefined,
    action: Exclude<ReferenceHelperAction, 'pending'>,
    payload: ReferenceHelperActionPayload = {}
  ) {
    if (!id) return

    void $fetch(`/api/reference-helpers/events/${id}/action`, {
      method: 'POST',
      body: {
        action,
        ...payload
      }
    }).catch((error) => {
      console.warn('Failed to log reference helper action:', error)
    })
  }

  return {
    logReferenceHelperEvent,
    logReferenceHelperAction
  }
}
