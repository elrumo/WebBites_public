import { defineHandler, readBody, HTTPError, setResponseHeader, setResponseHeaders } from 'nitro/h3'
import { initParseForBoards } from '#root/server/utils/boardUtils'
import { resolveActingUserId } from '#root/server/utils/requireUser'
import { getUserWithPlan, getPlanTier } from '#root/server/utils/plans'
import { getOpenAI, getTextModel } from '#root/server/utils/aiClients'
import {
  AI_WRITING_LIMITS,
  aiWritingModel,
  AI_WRITING_TONES,
  AI_DRAFT_KINDS,
  actionNeedsText,
  buildAiWritingMessages,
  cleanAiWritingOutput,
  clipContext,
  isAiWritingAction,
  isAiDraftKind,
  type AiWritingRequest,
  type AiWritingTone,
} from '#root/server/utils/aiWriting'
import { reserveAiWriting } from '#root/server/utils/aiWritingMeter'
import { buildAiAnswerStream } from '#root/server/utils/aiWritingStream'
import { recordAiMetric, type AiOutcome } from '#root/server/utils/aiMetrics'
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['AI'],
    summary: 'Write or rewrite note text with AI',
    description:
      'The note editor\'s AI mode and `/ai` command. Runs one action (`continue`, `improve`, `fix`, `shorter`, `longer`, `simplify`, `summarize`, `bullets`, `tone`, `translate`, `explain`, `action_items`, `draft` with a `kind`, `ask`) on the given text through the LiteLLM proxy, on the same model for every plan. Metered per account: a per-minute limit and a monthly allowance, both larger on Plus. A spent allowance answers 429 with `errorType: UsageError` and `quotaKind: ai`. The answer is plain text with light Markdown (paragraphs, `- ` bullets, `1. ` steps, `## ` headings, bold, italic, code), never HTML. With `stream: true` the answer arrives as NDJSON: `{type:"delta",text}` lines as it is written, then `{type:"done",text,usage}` with the cleaned answer, or `{type:"error",message}`.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['action'],
            properties: {
              action: { type: 'string' },
              text: { type: 'string', description: 'The selection or block the action works on' },
              context: { type: 'string', description: 'Nearby note text, read but not rewritten' },
              prompt: { type: 'string', description: 'Free-form instruction, for `ask`' },
              language: { type: 'string', description: 'Target language, for `translate`' },
              tone: { type: 'string', enum: [...AI_WRITING_TONES] },
              kind: { type: 'string', enum: Object.keys(AI_DRAFT_KINDS), description: 'Template, for `draft`' },
              stream: { type: 'boolean', description: 'Stream the answer as NDJSON' },
            },
          },
        },
      },
    },
    responses: {
      200: { description: '`{ success, text, usage: { tier, used, limit, remaining, month } }`' },
      400: { description: 'Unknown action, or nothing to work on' },
      401: { description: 'Unauthorized' },
      413: { description: 'Text longer than the plan allows' },
      429: { description: 'Per-minute limit, or monthly allowance spent (`UsageError`, `quotaKind: ai`)' },
      502: { description: 'The model failed; the request was not counted' },
      503: { description: 'Metering unavailable; nothing was run' },
    },
  },
})

const MAX_PROMPT_CHARS = 1_000

export default defineHandler(async (event) => {
  initParseForBoards()
  const userId = await resolveActingUserId(event)
  const body = (await readBody(event).catch(() => null)) || {}

  if (!isAiWritingAction(body.action)) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'Unknown AI action' })
  }

  const request: AiWritingRequest = {
    action: body.action,
    text: typeof body.text === 'string' ? body.text.trim() : '',
    context: typeof body.context === 'string' ? body.context : '',
    prompt: typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : '',
    language: typeof body.language === 'string' ? body.language.trim().slice(0, 40) : undefined,
    tone: (AI_WRITING_TONES as readonly string[]).includes(body.tone) ? body.tone as AiWritingTone : undefined,
    kind: isAiDraftKind(body.kind) ? body.kind : undefined,
  }
  const stream = body.stream === true

  if (actionNeedsText(request.action) && !request.text) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'Select some text first' })
  }
  if ((request.action === 'ask' || request.action === 'draft') && !request.prompt) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'Tell the AI what to write' })
  }
  if (request.action === 'draft' && !request.kind) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'Unknown draft template' })
  }

  const { plan } = await getUserWithPlan(userId)
  const tier = getPlanTier(plan)
  const limits = AI_WRITING_LIMITS[tier]
  const startedAt = Date.now()
  const track = (outcome: AiOutcome, extra: { ms?: number; ttftMs?: number; tokensIn?: number; tokensOut?: number } = {}) =>
    recordAiMetric({ action: request.action, tier, outcome, userId, ...extra })

  if (request.text.length > limits.maxInputChars) {
    track('too_long')
    throw new HTTPError({
      statusCode: 413,
      statusMessage: tier === 'free'
        ? `That's too much text for one AI request on the Free plan (${limits.maxInputChars.toLocaleString('en-US')} characters). Select less, or upgrade to Plus for ${AI_WRITING_LIMITS.plus.maxInputChars.toLocaleString('en-US')}.`
        : `That's too much text for one AI request (${limits.maxInputChars.toLocaleString('en-US')} characters). Select less.`,
      data: tier === 'free' ? { errorType: 'UsageError', quotaKind: 'ai' } : undefined,
    })
  }
  request.context = clipContext(request.context, limits.maxContextChars)

  const reservation = await reserveAiWriting(userId, tier)
  if (reservation.ok === false) {
    track(reservation.reason === 'monthly' ? 'refused_monthly' : reservation.reason === 'rate' ? 'refused_rate' : 'unavailable')
    if (reservation.retryAfter) setResponseHeader(event, 'Retry-After', reservation.retryAfter)
    throw new HTTPError({
      statusCode: reservation.reason === 'unavailable' ? 503 : 429,
      statusMessage: reservation.message,
      data: reservation.reason === 'monthly'
        ? { errorType: 'UsageError', quotaKind: 'ai', usage: reservation.quota }
        : { reason: reservation.reason, retryAfter: reservation.retryAfter },
    })
  }

  const params = {
    model: getTextModel(aiWritingModel()),
    messages: buildAiWritingMessages(request),
    max_tokens: limits.maxOutputTokens,
    temperature: request.action === 'fix' || request.action === 'translate' ? 0.2 : 0.6,
  }
  const failed = async (error: any) => {
    await reservation.refund()
    track('failed', { ms: Date.now() - startedAt })
    console.error(`[aiWriting] ${request.action} failed for ${userId}:`, error?.status || '', error?.message)
    return new HTTPError({
      statusCode: 502,
      statusMessage: 'The AI couldn\'t answer just now. Nothing was counted — try again.',
    })
  }

  if (!stream) {
    try {
      const completion = await getOpenAI('aiWriting').chat.completions.create(
        params as any,
        { timeout: 60_000, maxRetries: 1 },
      )
      const text = cleanAiWritingOutput(completion?.choices?.[0]?.message?.content || '')
      if (!text) throw new Error('Empty answer from the model')
      track('ok', {
        ms: Date.now() - startedAt,
        tokensIn: completion?.usage?.prompt_tokens,
        tokensOut: completion?.usage?.completion_tokens,
      })
      return { success: true, text, usage: reservation.quota }
    } catch (error: any) {
      throw await failed(error)
    }
  }

  // ── Streaming ─────────────────────────────────────────────────────────
  // Opening the upstream stream can still fail cleanly (status not sent yet).
  // Token counts come in a last usage chunk when asked for; a provider that
  // won't take the option gets the request again without it.
  const openStream = (withUsage: boolean) => getOpenAI('aiWriting').chat.completions.create(
    { ...params, stream: true, ...(withUsage ? { stream_options: { include_usage: true } } : {}) } as any,
    { timeout: 60_000, maxRetries: 1 },
  )
  let upstream: any
  try {
    upstream = await openStream(true).catch((error: any) => {
      if (/stream_options|include_usage/i.test(error?.message || '')) return openStream(false)
      throw error
    })
  } catch (error: any) {
    throw await failed(error)
  }

  const answer = buildAiAnswerStream({
    upstream,
    quota: reservation.quota,
    refund: reservation.refund,
    log: (message) => console.error(`[aiWriting] ${request.action} stream failed for ${userId}:`, message),
    startedAt,
    onFinish: ({ outcome, ...measured }) => track(outcome, measured),
  })

  // Same reason as streamAudio: a returned web stream is flushed as it fills,
  // where res.write() under the Bun preset is buffered to the end.
  setResponseHeaders(event, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  return answer
})
