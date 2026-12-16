/**
 * The apps' Assistant on the WebBites model: one model call per request.
 *
 * The app holds the conversation and the tools. It sends the whole transcript
 * (OpenAI chat format) and its tool definitions; the model answers with tool
 * calls, which the app runs against the user's own library and sends back, or
 * with a call to the app's `reply` tool, which is the answer. So this side
 * never reads anyone's library: it checks the request's shape and size, picks
 * the model, and meters the call.
 */

export type AssistantRole = 'system' | 'user' | 'assistant' | 'tool'

export interface AssistantToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface AssistantMessage {
  role: AssistantRole
  content: string | null
  tool_call_id?: string
  tool_calls?: AssistantToolCall[]
}

export interface AssistantTool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export const ASSISTANT_LIMITS = {
  maxMessages: 80,
  /** The transcript as JSON: a long chat with big tool results fits, a pasted book does not. */
  maxTranscriptChars: 160_000,
  maxTools: 10,
  maxToolsChars: 60_000,
  /** The reply schema is the big one; the cap leaves room for reasoning models to think first. */
  maxOutputTokens: 8_000,
} as const

/** `AI_ASSISTANT_MODEL`, else the notes-writing model, else the text model. */
export function aiAssistantModel(): string | undefined {
  return process.env.AI_ASSISTANT_MODEL?.trim() || process.env.AI_WRITING_MODEL?.trim() || undefined
}

const ROLES: readonly AssistantRole[] = ['system', 'user', 'assistant', 'tool']
const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/

export class AssistantRequestError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message)
  }
}

const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readToolCall(raw: unknown): AssistantToolCall {
  if (!isObject(raw) || typeof raw.id !== 'string' || !isObject(raw.function)
    || typeof raw.function.name !== 'string' || typeof raw.function.arguments !== 'string') {
    throw new AssistantRequestError('Malformed tool call')
  }
  return { id: raw.id, type: 'function', function: { name: raw.function.name, arguments: raw.function.arguments } }
}

function readMessage(raw: unknown, index: number): AssistantMessage {
  if (!isObject(raw) || !ROLES.includes(raw.role)) throw new AssistantRequestError('Unknown message role')
  const role = raw.role as AssistantRole
  if (role === 'system' && index !== 0) throw new AssistantRequestError('Only the first message can be the system message')
  const content = typeof raw.content === 'string' ? raw.content : null
  const message: AssistantMessage = { role, content }
  if (role === 'tool') {
    if (typeof raw.tool_call_id !== 'string' || content === null) throw new AssistantRequestError('A tool result needs its call id and text')
    message.tool_call_id = raw.tool_call_id
  }
  if (role === 'assistant' && Array.isArray(raw.tool_calls) && raw.tool_calls.length) {
    message.tool_calls = raw.tool_calls.map(readToolCall)
  }
  if (content === null && !message.tool_calls) throw new AssistantRequestError('A message has no text')
  return message
}

function readTool(raw: unknown): AssistantTool {
  const fn = isObject(raw) ? raw.function : undefined
  if (!isObject(fn) || typeof fn.name !== 'string' || !TOOL_NAME.test(fn.name)
    || typeof fn.description !== 'string' || !isObject(fn.parameters)) {
    throw new AssistantRequestError('Malformed tool')
  }
  return { type: 'function', function: { name: fn.name, description: fn.description.slice(0, 1_000), parameters: fn.parameters } }
}

/**
 * Checks and copies a request body, keeping only the fields the model needs.
 * Throws AssistantRequestError (400, or 413 when it is too long).
 */
export function readAssistantRequest(body: unknown): { messages: AssistantMessage[]; tools: AssistantTool[] } {
  if (!isObject(body) || !Array.isArray(body.messages) || !Array.isArray(body.tools)) {
    throw new AssistantRequestError('Send messages and tools')
  }
  if (!body.messages.length || body.messages.at(-1)?.role === 'assistant') {
    throw new AssistantRequestError('The last message must be the user’s or a tool result')
  }
  if (body.messages.length > ASSISTANT_LIMITS.maxMessages
    || JSON.stringify(body.messages).length > ASSISTANT_LIMITS.maxTranscriptChars) {
    throw new AssistantRequestError('This conversation is too long. Start a new chat.', 413)
  }
  if (!body.tools.length || body.tools.length > ASSISTANT_LIMITS.maxTools
    || JSON.stringify(body.tools).length > ASSISTANT_LIMITS.maxToolsChars) {
    throw new AssistantRequestError('Too many tools, or none')
  }
  return { messages: body.messages.map(readMessage), tools: body.tools.map(readTool) }
}

/** The model's message as the app appends it to its transcript: no reasoning text, no provider extras. */
export function toAssistantMessage(raw: any): AssistantMessage {
  const calls = Array.isArray(raw?.tool_calls) ? raw.tool_calls : []
  const message: AssistantMessage = {
    role: 'assistant',
    content: typeof raw?.content === 'string' && raw.content.trim() ? raw.content : null,
  }
  const toolCalls = calls
    .filter((call: any) => typeof call?.function?.name === 'string')
    .map((call: any, index: number) => ({
      // Some providers leave the id out; the app needs one to answer the call.
      id: typeof call.id === 'string' && call.id ? call.id : `call_${index}`,
      type: 'function' as const,
      function: { name: call.function.name, arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '{}' },
    }))
  if (toolCalls.length) message.tool_calls = toolCalls
  return message
}
