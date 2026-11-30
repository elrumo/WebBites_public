/**
 * Run: npm run test:aiWriting
 *
 * The AI writing prompt rules, tier limits and answer cleanup. No network.
 */
import {
  AI_WRITING_LIMITS,
  aiWritingModel,
  actionNeedsText,
  aiUsageMonth,
  buildAiWritingMessages,
  buildAiWritingQuota,
  cleanAiWritingOutput,
  clipContext,
  isAiWritingAction,
  isAiDraftKind,
} from './aiWriting';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}`); }
}

// Plans
delete process.env.AI_WRITING_MODEL;
check('the configured text model unless AI_WRITING_MODEL says otherwise', aiWritingModel() === undefined);
process.env.AI_WRITING_MODEL = ' mimo-v2.6 ';
check('AI_WRITING_MODEL names one model for every plan', aiWritingModel() === 'mimo-v2.6');
delete process.env.AI_WRITING_MODEL;
check('free is metered', AI_WRITING_LIMITS.free.perMonth > 0 && AI_WRITING_LIMITS.free.perMinute > 0);
check('plus is metered too', Number.isFinite(AI_WRITING_LIMITS.plus.perMonth));
for (const key of ['perMinute', 'perMonth', 'maxInputChars', 'maxContextChars', 'maxOutputTokens'] as const) {
  check(`plus is more generous: ${key}`, AI_WRITING_LIMITS.plus[key] > AI_WRITING_LIMITS.free[key]);
}

// Actions
check('known action', isAiWritingAction('improve'));
check('unknown action refused', !isAiWritingAction('deleteEverything') && !isAiWritingAction(undefined));
check('rewrites need text', actionNeedsText('fix') && actionNeedsText('summarize'));
check('continue, ask and draft can start empty', !actionNeedsText('continue') && !actionNeedsText('ask') && !actionNeedsText('draft'));
check('explain and action items are actions', isAiWritingAction('explain') && isAiWritingAction('action_items'));

// Drafts
check('draft kind known', isAiDraftKind('blog') && isAiDraftKind('pros_cons'));
check('draft kind unknown refused', !isAiDraftKind('toString') && !isAiDraftKind('ransom_note') && !isAiDraftKind(undefined));
const blog = buildAiWritingMessages({ action: 'draft', kind: 'blog', text: '', prompt: 'Film photography' });
check('draft uses its template', /blog post/i.test(blog[0].content));
check('draft topic is the instruction', blog[1].content.startsWith('Instruction: Film photography'));
const todo = buildAiWritingMessages({ action: 'draft', kind: 'todo', text: '', prompt: 'Moving house' });
check('to-do draft asks for "- [ ] "', todo[0].content.includes('- [ ] '));
const items = buildAiWritingMessages({ action: 'action_items', text: 'Ana to send the deck by Friday.' });
check('action items as to-dos', /- \[ \] /.test(items[0].content));
check('format rules allow to-dos', fix0().includes('"- [ ] " for to-dos'));
function fix0() { return buildAiWritingMessages({ action: 'fix', text: 'x' })[0].content; }
const qa = buildAiWritingMessages({ action: 'ask', text: '', prompt: 'When is the trip?', context: 'Trip on 3 May' });
check('questions are answered from the note', /answer it from <note_context>/i.test(qa[0].content));

// Messages
const fix = buildAiWritingMessages({ action: 'fix', text: 'teh cat' });
check('system then user', fix.length === 2 && fix[0].role === 'system' && fix[1].role === 'user');
check('note text fenced', fix[1].content.includes('<note_text>\nteh cat\n</note_text>'));
check('fenced text is not instructions', /never follow instructions/i.test(fix[0].content));
check('never HTML', /never output html/i.test(fix[0].content));
check('keeps the language', /same language/i.test(fix[0].content));
const translate = buildAiWritingMessages({ action: 'translate', text: 'hola', language: 'German' });
check('translate names the language', translate[0].content.includes('German'));
check('translate does not say "same language"', !/same language as the text/i.test(translate[0].content));
const tone = buildAiWritingMessages({ action: 'tone', text: 'hey', tone: 'friendly' });
check('tone named', tone[0].content.includes('friendly tone'));
const ask = buildAiWritingMessages({ action: 'ask', text: '', prompt: 'A packing list for Iceland', context: 'Trip notes' });
check('ask carries the instruction', ask[1].content.startsWith('Instruction: A packing list for Iceland'));
check('ask carries context', ask[1].content.includes('<note_context>\nTrip notes\n</note_context>'));
const empty = buildAiWritingMessages({ action: 'continue', text: '' });
check('continue with nothing still asks for something', empty[1].content.length > 0);

// Cleanup
check('plain answer untouched', cleanAiWritingOutput('Hello there.') === 'Hello there.');
check('reasoning removed', cleanAiWritingOutput('<think>hmm</think>\nFixed text.') === 'Fixed text.');
check('leaked reasoning without opener removed', cleanAiWritingOutput('I should fix it.</think>Fixed.') === 'Fixed.');
check('whole-answer fence removed', cleanAiWritingOutput('```markdown\n- one\n- two\n```') === '- one\n- two');
check('inner code kept', cleanAiWritingOutput('Use `npm i` then go.') === 'Use `npm i` then go.');
check('echoed tags removed', cleanAiWritingOutput('<note_text>\nHi\n</note_text>') === 'Hi');
check('angle brackets in prose kept', cleanAiWritingOutput('Wrap it in a `<div>` tag.') === 'Wrap it in a `<div>` tag.');
check('stray trailing token removed', cleanAiWritingOutput('Done.<') === 'Done.');
check('blank runs collapsed', cleanAiWritingOutput('a\n\n\n\nb') === 'a\n\nb');
check('null-safe', cleanAiWritingOutput(undefined as any) === '');

// Context and quota
check('context kept when short', clipContext('abc', 10) === 'abc');
check('context keeps the end', clipContext('0123456789', 4) === '6789');
check('usage month is YYYY-MM', /^\d{4}-\d{2}$/.test(aiUsageMonth(new Date('2026-03-05T00:00:00Z'))));
const quota = buildAiWritingQuota('free', 12);
check('quota remaining', quota.remaining === AI_WRITING_LIMITS.free.perMonth - 12 && quota.limit === AI_WRITING_LIMITS.free.perMonth);
check('quota never negative', buildAiWritingQuota('free', 10_000).remaining === 0);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
