import { defineHandler, readBody, HTTPError, setResponseHeader } from 'nitro/h3'
import { defineRouteMeta } from 'nitro'
import { initParseForBoards } from '#root/server/utils/boardUtils'
import { resolveActingUserId } from '#root/server/utils/requireUser'
import { getUserWithPlan, getPlanTier, isPaidPlan } from '#root/server/utils/plans'
import { isBillingEnabled } from '#root/server/utils/billing'
import { getOpenAI, getTextModel } from '#root/server/utils/aiClients'
import { reserveAiWriting } from '#root/server/utils/aiWritingMeter'
import { recordAiMetric, type AiOutcome } from '#root/server/utils/aiMetrics'
import {
  ASSISTANT_LIMITS,
  AssistantRequestError,
  aiAssistantModel,
  readAssistantRequest,
  toAssistantMessage,
} from '#root/server/utils/aiAssistant'

defineRouteMeta({
  openAPI: {
    tags: ['AI'],
    summary: 'One step of the apps’ Assistant on the WebBites model',
    description:
      'Runs one model call for the iPhone, iPad and Mac Assistant when the user picks the WebBites model. The app sends the whole conversation in OpenAI chat format (`messages`: an optional first `system` message, then `user`, `assistant` with `tool_calls`, and `tool` results) and its tool definitions (`tools`, JSON Schema parameters). The answer is the model’s next message: tool calls for the app to run against the user’s library and send back in the next request, or a call to the app’s answer tool. Paid plans only on a hosted server (402 otherwise); every call counts against the same per-minute limit and monthly AI allowance as note writing.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['messages', 'tools'],
            properties: {
              messages: { type: 'array', items: { type: 'object' } },
              tools: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
    },
    responses: {
      200: { description: '`{ success, message: { role, content, tool_calls? }, usage }`' },
      400: { description: 'Malformed messages or tools' },
      401: { description: 'Unauthorized' },
      402: { description: 'The account is not on a paid plan' },
      413: { description: 'The conversation is too long' },
      429: { description: 'Per-minute limit, or monthly AI allowance spent' },
      502: { description: 'The model failed; the call was not counted' },
      503: { description: 'No model configured, or metering unavailable' },
    },
  },
})

export default defineHandler(async (event) => {
  initParseForBoards()
  const userId = await resolveActingUserId(event)
  const body = await readBody(event).catch(() => null)

  let request: ReturnType<typeof readAssistantRequest>
  try {
    request = readAssistantRequest(body)
  } catch (error) {
    if (error instanceof AssistantRequestError) {
      throw new HTTPError({ status: error.status, statusText: error.message, message: error.message })
    }
    throw error
  }

  const { plan } = await getUserWithPlan(userId)
  // 402, not 403: the apps take a 403 as a stale API key and mint a new one.
  if (isBillingEnabled() && !isPaidPlan(plan)) {
    const message = 'The WebBites model is part of Plus. Pick one of Apple’s models in the Assistant, or upgrade.'
    throw new HTTPError({ status: 402, statusText: message, message })
  }
  const tier = getPlanTier(plan)
  const startedAt = Date.now()
  const track = (outcome: AiOutcome, extra: { tokensIn?: number; tokensOut?: number } = {}) =>
    recordAiMetric({ action: 'assistant', tier, outcome, userId, ms: Date.now() - startedAt, ...extra })

  const reservation = await reserveAiWriting(userId, tier)
  if (reservation.ok === false) {
    track(reservation.reason === 'monthly' ? 'refused_monthly' : reservation.reason === 'rate' ? 'refused_rate' : 'unavailable')
    if (reservation.retryAfter) setResponseHeader(event, 'Retry-After', reservation.retryAfter)
    throw new HTTPError({
      status: reservation.reason === 'unavailable' ? 503 : 429,
      statusText: reservation.message,
      message: reservation.message,
    })
  }

  const ask = (toolChoice: 'required' | 'auto') => getOpenAI('assistant').chat.completions.create(
    {
      model: getTextModel(aiAssistantModel()),
      messages: request.messages,
      tools: request.tools,
      // The app's answer is itself a tool call, so every turn ends in one.
      tool_choice: toolChoice,
      max_tokens: ASSISTANT_LIMITS.maxOutputTokens,
      temperature: 0.3,
    } as any,
    { timeout: 90_000, maxRetries: 1 },
  )

  try {
    // A provider that can't force a tool call still answers with one most of the time.
    const completion: any = await ask('required').catch((error: any) => {
      if (/tool_choice|required/i.test(error?.message || '')) return ask('auto')
      throw error
    })
    const message = toAssistantMessage(completion?.choices?.[0]?.message)
    if (!message.content && !message.tool_calls) throw new Error(`Empty answer (finish_reason ${completion?.choices?.[0]?.finish_reason})`)
    track('ok', { tokensIn: completion?.usage?.prompt_tokens, tokensOut: completion?.usage?.completion_tokens })
    return { success: true, message, usage: reservation.quota }
  } catch (error: any) {
    await reservation.refund()
    track('failed')
    console.error(`[assistant] model call failed for ${userId}:`, error?.status || '', error?.message)
    const message = 'The WebBites model couldn’t answer just now. Nothing was counted — try again.'
    throw new HTTPError({ status: 502, statusText: message, message })
  }
})
