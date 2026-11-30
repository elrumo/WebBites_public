import { cleanAiWritingOutput, type AiWritingQuota } from './aiWriting'

/** How a streamed answer ended, for telemetry. */
export interface AiStreamResult {
  outcome: 'ok' | 'empty' | 'failed' | 'partial' | 'cancelled'
  /** From the request starting to the first token, when one arrived. */
  ttftMs?: number
  /** From the request starting to the end of the stream. */
  ms: number
  tokensIn?: number
  tokensOut?: number
}

/**
 * The NDJSON body of a streamed AI writing answer:
 *   {"type":"delta","text":"…"}   as the model writes
 *   {"type":"done","text":"…","usage":{…}}   the cleaned whole answer
 *   {"type":"error","message":"…"}   instead of `done`
 *
 * Billing follows what was delivered: an answer that fails or comes back
 * empty before any text reached the reader is refunded; one that stops
 * partway has already cost tokens and stays counted. Cancelling (Stop, or the
 * panel closing) aborts the upstream request so no more tokens are spent, and
 * is refunded too if nothing had arrived yet.
 *
 * `upstream` is the OpenAI SDK's stream — any async iterable of chunks with
 * `choices[0].delta.content` (and, with `stream_options.include_usage`, a
 * last chunk carrying `usage`), plus an optional `controller` to abort.
 * `onFinish` is told exactly once how it ended.
 */
export function buildAiAnswerStream({ upstream, quota, refund, log, onFinish, startedAt = Date.now() }: {
  upstream: AsyncIterable<any> & { controller?: { abort?: () => void } }
  quota: AiWritingQuota | null
  refund: () => Promise<void>
  log?: (message: string) => void
  onFinish?: (result: AiStreamResult) => void
  startedAt?: number
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let written = ''
  let firstTokenAt = 0
  let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null
  let finished = false

  const finish = (outcome: AiStreamResult['outcome']) => {
    if (finished) return
    finished = true
    try {
      onFinish?.({
        outcome,
        ms: Date.now() - startedAt,
        ttftMs: firstTokenAt ? firstTokenAt - startedAt : undefined,
        tokensIn: usage?.prompt_tokens,
        // Without a usage chunk, ~4 characters a token is close enough to chart.
        tokensOut: usage?.completion_tokens ?? (written ? Math.ceil(written.length / 4) : undefined),
      })
    } catch {
      // Telemetry never breaks an answer.
    }
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
        } catch {
          // Reader already gone.
        }
      }
      try {
        for await (const chunk of upstream) {
          if (chunk?.usage) usage = chunk.usage
          const delta = chunk?.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta) {
            if (!firstTokenAt) firstTokenAt = Date.now()
            written += delta
            send({ type: 'delta', text: delta })
          }
        }
        if (finished) return
        const text = cleanAiWritingOutput(written)
        if (text) {
          send({ type: 'done', text, usage: quota })
          finish('ok')
        } else {
          await refund()
          send({ type: 'error', message: 'The AI came back empty. Nothing was counted — try again.' })
          finish('empty')
        }
      } catch (error: any) {
        if (finished) return
        log?.(error?.message || String(error))
        if (!written) await refund()
        send({
          type: 'error',
          message: written
            ? 'The AI stopped partway through. Try again.'
            : 'The AI couldn\'t answer just now. Nothing was counted — try again.',
        })
        finish(written ? 'partial' : 'failed')
      }
      try {
        controller.close()
      } catch {
        // Already cancelled.
      }
    },
    cancel() {
      // Stopped before a word arrived: the reader got nothing, so it costs nothing.
      if (!written && !finished) refund().catch(() => {})
      finish('cancelled')
      upstream?.controller?.abort?.()
    },
  })
}
