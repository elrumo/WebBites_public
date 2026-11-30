/**
 * Turns an AI answer into editor content.
 *
 * The backend asks the model for plain text with a little Markdown (see
 * `aiWriting.ts` in webbites-backend): blank-line paragraphs, `- ` bullets,
 * `1. ` steps, `- [ ] ` to-dos, `#`–`###` headings, `> ` quotes, fenced code, and **bold**,
 * *italic* and `code` inline. This reads exactly that into TipTap JSON —
 * nodes this editor already has, so the HTML stays what the native apps parse.
 *
 * Nothing here parses HTML: a `<script>` in an answer is just text.
 */

const INLINE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+`|\*[^*\s\n][^*\n]*?\*|_[^_\s\n][^_\n]*?_)/g

/** Inline text with bold, italic and code marks. */
export function aiInline(text) {
  const nodes = []
  let last = 0
  const source = String(text ?? '')
  for (const match of source.matchAll(INLINE)) {
    const token = match[0]
    if (match.index > last) nodes.push({ type: 'text', text: source.slice(last, match.index) })
    if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push({ type: 'text', text: token.slice(2, -2), marks: [{ type: 'bold' }] })
    } else if (token.startsWith('`')) {
      nodes.push({ type: 'text', text: token.slice(1, -1), marks: [{ type: 'code' }] })
    } else {
      nodes.push({ type: 'text', text: token.slice(1, -1), marks: [{ type: 'italic' }] })
    }
    last = match.index + token.length
  }
  if (last < source.length) nodes.push({ type: 'text', text: source.slice(last) })
  return nodes.filter((node) => node.text.length > 0)
}

function paragraph(text) {
  const content = aiInline(text)
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
}

/** Block nodes for an answer. Never empty: no text gives one empty paragraph. */
export function aiTextToBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let list = null // { type: 'bulletList' | 'orderedList' | 'taskList', content: [] }
  let code = null // string[] while inside a fence

  const closeList = () => {
    if (list) blocks.push(list)
    list = null
  }

  for (const line of lines) {
    if (code) {
      if (/^\s*```/.test(line)) {
        const body = code.join('\n')
        blocks.push(body ? { type: 'codeBlock', content: [{ type: 'text', text: body }] } : { type: 'codeBlock' })
        code = null
      } else {
        code.push(line)
      }
      continue
    }

    if (/^\s*```/.test(line)) {
      closeList()
      code = []
      continue
    }

    if (!line.trim()) {
      closeList()
      continue
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/)
    if (heading) {
      closeList()
      const content = aiInline(heading[2].trim())
      blocks.push({ type: 'heading', attrs: { level: Math.min(heading[1].length, 3) }, ...(content.length ? { content } : {}) })
      continue
    }

    // "- [ ] task" / "- [x] done" — the same task list the "/" palette makes.
    const task = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/)
    if (task) {
      if (list && list.type !== 'taskList') closeList()
      if (!list) list = { type: 'taskList', content: [] }
      list.content.push({
        type: 'taskItem',
        attrs: { checked: task[1].toLowerCase() === 'x' },
        content: [paragraph(task[2].trim())],
      })
      continue
    }

    const bullet = line.match(/^\s*[-*•]\s+(.*)$/)
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/)
    if (bullet || numbered) {
      const type = bullet ? 'bulletList' : 'orderedList'
      if (list && list.type !== type) closeList()
      if (!list) list = { type, content: [] }
      list.content.push({ type: 'listItem', content: [paragraph((bullet || numbered)[1].trim())] })
      continue
    }

    const quote = line.match(/^\s*>\s?(.*)$/)
    if (quote) {
      closeList()
      const previous = blocks[blocks.length - 1]
      // Consecutive "> " lines are one quote.
      if (previous?.type === 'blockquote') previous.content.push(paragraph(quote[1].trim()))
      else blocks.push({ type: 'blockquote', content: [paragraph(quote[1].trim())] })
      continue
    }

    closeList()
    blocks.push(paragraph(line.trim()))
  }

  closeList()
  if (code) {
    const body = code.join('\n')
    blocks.push(body ? { type: 'codeBlock', content: [{ type: 'text', text: body }] } : { type: 'codeBlock' })
  }
  return blocks.length ? blocks : [{ type: 'paragraph' }]
}

/**
 * What to insert for an answer. A one-paragraph answer goes in as inline
 * text, so rewriting part of a sentence doesn't split it into new blocks;
 * anything longer goes in as blocks.
 */
export function aiTextToContent(text) {
  const blocks = aiTextToBlocks(text)
  if (blocks.length === 1 && blocks[0].type === 'paragraph') return blocks[0].content || []
  return blocks
}

/**
 * An answer still being written, tidied for display: a reasoning block — closed
 * or still open — is hidden, so the preview never flashes the model thinking
 * aloud. The finished answer comes back cleaned by the server.
 */
export function cleanPartialAiText(text) {
  let value = String(text ?? '')
  value = value.replace(/<think>[\s\S]*?<\/think>/gi, '')
  value = value.replace(/^[\s\S]*?<\/think>/i, '')
  value = value.replace(/<think>[\s\S]*$/i, '')
  return value.replace(/^\s+/, '')
}
