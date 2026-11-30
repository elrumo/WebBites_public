/**
 * Run: npm run test:aiWritingStream
 *
 * The streamed AI answer: what reaches the reader, and when a request is
 * refunded. A fake model stream stands in for the proxy. No network.
 */
import { buildAiAnswerStream } from './aiWritingStream';
import { buildAiWritingQuota } from './aiWriting';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}`); }
}

const chunk = (text: string) => ({ choices: [{ delta: { content: text } }] });

function fakeModel(parts: string[], { failAfter, usage, delay = 1 }: { failAfter?: number; usage?: any; delay?: number } = {}) {
  const model: any = {
    aborted: false,
    controller: { abort: () => { model.aborted = true; } },
    async *[Symbol.asyncIterator]() {
      for (let i = 0; i < parts.length; i++) {
        if (failAfter === i) throw new Error('upstream died');
        await new Promise((r) => setTimeout(r, delay));
        if (model.aborted) throw new Error('aborted');
        yield chunk(parts[i]);
      }
      if (failAfter === parts.length) throw new Error('upstream died');
      if (usage) yield { choices: [], usage };
    },
  };
  return model;
}

async function run(model: any, { cancelAfterFirst = false, cancelAtOnce = false } = {}) {
  let refunds = 0;
  const finishes: any[] = [];
  const stream = buildAiAnswerStream({
    upstream: model,
    quota: buildAiWritingQuota('free', 5),
    refund: async () => { refunds++; },
    onFinish: (result) => finishes.push(result),
  });
  const reader = stream.getReader();
  if (cancelAtOnce) {
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 20));
    return { events: [], refunds, finishes };
  }
  const decoder = new TextDecoder();
  let raw = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    if (cancelAfterFirst) { await reader.cancel(); break; }
  }
  const events = raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  await new Promise((r) => setTimeout(r, 20));
  return { events, refunds, finishes };
}

(async () => {
  {
    const { events, refunds } = await run(fakeModel(['Hello ', '**world**', '.']));
    check('deltas arrive in order', events.filter((e) => e.type === 'delta').map((e) => e.text).join('') === 'Hello **world**.');
    const done = events[events.length - 1];
    check('ends with done + cleaned text', done.type === 'done' && done.text === 'Hello **world**.');
    check('done carries usage', done.usage?.remaining === 35);
    check('a delivered answer is not refunded', refunds === 0);
  }
  {
    const { events } = await run(fakeModel(['<think>plan', ' it</think>', 'Answer']));
    check('done text drops reasoning', events[events.length - 1].text === 'Answer');
  }
  {
    const { events, refunds } = await run(fakeModel(['  ', '\n']));
    check('empty answer ends in error', events[events.length - 1].type === 'error');
    check('empty answer is refunded', refunds === 1);
  }
  {
    const { events, refunds } = await run(fakeModel(['a', 'b'], { failAfter: 0 }));
    check('failure before any text: error, no deltas', events.length === 1 && events[0].type === 'error');
    check('failure before any text is refunded', refunds === 1);
  }
  {
    const { events, refunds } = await run(fakeModel(['a', 'b'], { failAfter: 1 }));
    check('failure partway: delta then error', events[0].type === 'delta' && events[events.length - 1].type === 'error');
    check('failure partway is not refunded (tokens spent)', refunds === 0);
  }
  {
    const model = fakeModel(['a', 'b', 'c']);
    await run(model, { cancelAfterFirst: true });
    check('cancelling aborts the upstream request', model.aborted === true);
  }

  // Telemetry: how each one ended, reported exactly once.
  {
    const { finishes } = await run(fakeModel(['Hi ', 'there'], { usage: { prompt_tokens: 12, completion_tokens: 3 } }));
    check('ok reported once', finishes.length === 1 && finishes[0].outcome === 'ok');
    check('time to first token measured', typeof finishes[0].ttftMs === 'number' && finishes[0].ttftMs >= 0 && finishes[0].ms >= finishes[0].ttftMs);
    check('tokens from the usage chunk', finishes[0].tokensIn === 12 && finishes[0].tokensOut === 3);
  }
  {
    const { finishes } = await run(fakeModel(['abcdefgh']));
    check('tokens estimated without a usage chunk', finishes[0].tokensOut === 2 && finishes[0].tokensIn === undefined);
  }
  check('empty reported', (await run(fakeModel([' ']))).finishes[0].outcome === 'empty');
  check('failed reported', (await run(fakeModel(['a'], { failAfter: 0 }))).finishes[0].outcome === 'failed');
  check('partial reported', (await run(fakeModel(['a', 'b'], { failAfter: 1 }))).finishes[0].outcome === 'partial');
  {
    const { finishes, refunds } = await run(fakeModel(['a', 'b', 'c'], { delay: 5 }), { cancelAtOnce: true });
    check('stop before any text: cancelled and refunded', finishes.length === 1 && finishes[0].outcome === 'cancelled' && refunds === 1);
  }
  {
    const { finishes, refunds } = await run(fakeModel(['a', 'b', 'c'], { delay: 5 }), { cancelAfterFirst: true });
    check('stop after text: cancelled, counted', finishes.length === 1 && finishes[0].outcome === 'cancelled' && refunds === 0);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
