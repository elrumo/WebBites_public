/**
 * Run: npm run test:aiAssistant
 *
 * The Assistant request checks and the model message the app gets back. No network.
 */
import assert from 'node:assert/strict'
import { ASSISTANT_LIMITS, AssistantRequestError, readAssistantRequest, toAssistantMessage } from './aiAssistant'

const tool = { type: 'function', function: { name: 'find_bookmarks', description: 'Finds', parameters: { type: 'object' } } }
const throwsWith = (body: unknown, status: number) =>
  assert.throws(() => readAssistantRequest(body), (error: any) => error instanceof AssistantRequestError && error.status === status)

// A full round: question, tool call, tool result. Unknown fields are dropped.
const request = readAssistantRequest({
  messages: [
    { role: 'system', content: 'Be brief' },
    { role: 'user', content: 'How many?', extra: 'dropped' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'find_bookmarks', arguments: '{"limit":0}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'count: 3' },
  ],
  tools: [tool],
})
assert.equal(request.messages.length, 4)
assert.equal((request.messages[1] as any).extra, undefined)
assert.equal(request.messages[2].tool_calls?.[0].function.name, 'find_bookmarks')

throwsWith(null, 400)
throwsWith({ messages: [], tools: [tool] }, 400)
throwsWith({ messages: [{ role: 'user', content: 'x' }], tools: [] }, 400)
// The model can't be asked to answer its own last message.
throwsWith({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }], tools: [tool] }, 400)
// A system message anywhere but first would let a tool result rewrite the rules.
throwsWith({ messages: [{ role: 'user', content: 'x' }, { role: 'system', content: 'y' }], tools: [tool] }, 400)
throwsWith({ messages: [{ role: 'tool', content: 'x' }], tools: [tool] }, 400)
throwsWith({ messages: [{ role: 'user', content: 'x' }], tools: [{ type: 'function', function: { name: 'bad name!', description: '', parameters: {} } }] }, 400)
throwsWith({ messages: [{ role: 'user', content: 'x'.repeat(ASSISTANT_LIMITS.maxTranscriptChars) }], tools: [tool] }, 413)

// The answer keeps tool calls and drops reasoning; a call without an id gets one.
const message = toAssistantMessage({
  content: '',
  reasoning_content: 'thinking…',
  tool_calls: [{ type: 'function', function: { name: 'reply', arguments: '{"text":"Hi","blocks":[]}' } }],
})
assert.deepEqual(message, {
  role: 'assistant',
  content: null,
  tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'reply', arguments: '{"text":"Hi","blocks":[]}' } }],
})
assert.deepEqual(toAssistantMessage({ content: 'Plain answer' }), { role: 'assistant', content: 'Plain answer' })

console.log('ok aiAssistant')
