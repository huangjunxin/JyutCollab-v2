import { canReviewDialect, getReviewableDialects } from '../../auth'
import type { AgentActor } from '../core/contracts'

type VisibilityActor =
  | AgentActor
  | { id?: string; role?: string; dialectPermissions?: Array<{ dialectName: string; role?: string }> }
  | null
  | undefined

export function isReviewerOrAdmin(actor?: VisibilityActor): boolean {
  return actor?.role === 'admin' || actor?.role === 'reviewer'
}

export function canViewEntry(
  entry: { status?: string; createdBy?: string; dialect?: { name?: string } } | null | undefined,
  actor?: VisibilityActor
): boolean {
  if (!entry) return false
  if (entry.status === 'approved') return true
  if (isReviewerOrAdmin(actor)) return true
  if (actor?.id && entry.createdBy === actor.id) return true
  if (actor?.role && entry.dialect?.name && canReviewDialect({ role: actor.role, dialectPermissions: actor.dialectPermissions }, entry.dialect.name)) {
    return true
  }
  return false
}

export function buildEntryVisibilityFilter(actor?: VisibilityActor): Record<string, unknown> | null {
  if (isReviewerOrAdmin(actor)) return null
  const conditions: Record<string, unknown>[] = [{ status: 'approved' }]
  if (actor?.id) conditions.push({ createdBy: actor.id })
  if (actor?.role) {
    const reviewableDialects = getReviewableDialects({ role: actor.role, dialectPermissions: actor.dialectPermissions })
    if (reviewableDialects === 'all') return null
    if (reviewableDialects.length > 0) {
      conditions.push({ 'dialect.name': { $in: reviewableDialects } })
    }
  }
  return { $or: conditions }
}
