import { prisma } from '@/lib/db'
import { AWARD_ALERT_RULE_TYPES, awardIngestEnabled } from '@/lib/awards/hold'
import { getSessionUser } from '@/lib/auth'
import { ok } from '@/lib/api/response'

/**
 * Unread badge count for the nav. Polled by every page, so it stays a single
 * indexed COUNT and returns zero (not 401) when signed out — the nav shouldn't
 * have to special-case an error to render nothing.
 */
export async function GET() {
  const user = await getSessionUser()
  if (!user) return ok({ unreadCount: 0, authenticated: false })

  const unreadCount = await prisma.alertEvent.count({
    where: {
      userId: user.id,
      readAt: null,
      // Must match the inbox, or the badge counts alerts the user cannot open.
      ...(awardIngestEnabled() ? {} : { NOT: { ruleType: { in: [...AWARD_ALERT_RULE_TYPES] } } }),
    },
  })

  return ok({ unreadCount, authenticated: true })
}
