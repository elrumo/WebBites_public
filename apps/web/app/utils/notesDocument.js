/**
 * The notes field of a bookmark (`siteNotes`) between the plain text it is kept
 * as and the small document it is edited as, where a reference is one thing
 * that opens, not the Markdown it is written in.
 */
import { referenceToText, splitTextReferences } from './noteReferences'

function toNode({ text, reference }) {
  if (!reference) return { type: 'text', text }
  const { kind, id, label } = reference
  if (kind === 'tag') return { type: 'noteTag', attrs: { tag: id } }
  return kind === 'board'
    ? { type: 'noteBoard', attrs: { id, name: label } }
    : { type: 'noteMention', attrs: { id, title: label } }
}

export function notesToDocument(text, currentOrigin) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  return {
    type: 'doc',
    content: lines.map((line) => {
      const content = splitTextReferences(line, currentOrigin).map(toNode)
      return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
    }),
  }
}

function toText(node, before, after) {
  const { type, text = '', attrs = {} } = node
  if (type === 'noteMention') return referenceToText({ kind: 'note', id: attrs.id, label: attrs.title })
  if (type === 'noteBoard') return referenceToText({ kind: 'board', id: attrs.id, label: attrs.name })
  if (type !== 'noteTag') return text
  // Against a word, a bare #tag would not be read back as the tag it is.
  const stands = (!before || /[\s(]$/.test(before)) && (!after?.text || !/^[\p{L}\p{N}\p{M}_/-]/u.test(after.text))
  return referenceToText({ kind: 'tag', id: attrs.tag }, { bare: stands })
}

export const documentToNotes = (document) => (document?.content || []).map(({ content = [] }) => {
  let line = ''
  content.forEach((node, index) => { line += toText(node, line, content[index + 1]) })
  return line
}).join('\n')
