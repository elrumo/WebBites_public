import { defineHandler } from 'nitro/h3'
import { initParseForBoards } from '#root/server/utils/boardUtils'
import { resolveActingUserId } from '#root/server/utils/requireUser'
import { getUserWithPlan, getPlanTier } from '#root/server/utils/plans'
import { AI_WRITING_LIMITS } from '#root/server/utils/aiWriting'
import { readAiWritingQuota } from '#root/server/utils/aiWritingMeter'
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['AI'],
    summary: 'This month\'s AI writing allowance',
    description: 'How many AI writing requests the account has used this calendar month, out of its plan\'s allowance. Reading it spends nothing.',
    responses: {
      200: { description: '`{ success, usage: { tier, used, limit, remaining, month }, limits }`' },
      401: { description: 'Unauthorized' },
    },
  },
})

export default defineHandler(async (event) => {
  initParseForBoards()
  const userId = await resolveActingUserId(event)
  const { plan } = await getUserWithPlan(userId)
  const tier = getPlanTier(plan)
  const { maxInputChars } = AI_WRITING_LIMITS[tier]
  return {
    success: true,
    usage: await readAiWritingQuota(userId, tier),
    limits: { maxInputChars },
  }
})
