/**
 * Folding hourly Redis hashes into the admin AI-metrics payload.
 *
 * Run with:  npm run test:aiMetrics
 */
import { aggregateAiMetrics, aiHourKey, AI_OUTCOMES } from './aiMetrics';

let pass = 0, fail = 0;
const check = (name: string, cond: boolean) => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}`); }
};

check('hour key is UTC YYYYMMDDHH', aiHourKey(new Date('2026-11-24T07:45:00Z')) === 'ai_metrics:2026112407');

const m = aggregateAiMetrics([
  { hour: 'h1', hash: {
    'req:improve:free:ok': '3',
    'req:improve:free:failed': '1',
    'req:improve:plus:ok': '2',
    'ms:improve': '5000',
    'ttft:improve': '1200',
    'ttftn:improve': '4',
    'tin:free': '300', 'tout:free': '150',
    'tin:plus': '400', 'tout:plus': '200',
    'user:u1': '3', 'utok:u1': '450', 'utier:u1': 'free',
    'user:u2': '2', 'utok:u2': '600', 'utier:u2': 'plus',
  } },
  { hour: 'h2', hash: {} },
  { hour: 'h3', hash: {
    'req:draft:free:refused_monthly': '2',
    'req:ask:free:too_long': '1',
    'req:ask:plus:cancelled': '1',
    'req:ask:plus:partial': '1',
    'limit:u3': '1', 'utier:u3': 'free',
    'req:ask:plus:bogus': '9',
  } },
]);

check('one series point per hour', m.series.length === 3 && m.series[1].requests === 0);
check('requests count every known outcome, ignore unknown', m.totals.requests === 11);
check('hour 1 split', m.series[0].requests === 6 && m.series[0].ok === 5 && m.series[0].failed === 1);
check('refusals include monthly and too long', m.series[2].refused === 3 && m.totals.refused === 3);
check('partial counts as failed', m.totals.failed === 2);
check('cancelled tracked on its own', m.totals.cancelled === 1 && m.outcomes.cancelled === 1);
check('success rate over requests that ran', Math.abs(m.totals.successRate - 5 / 8) < 1e-9);
check('average latency over answered', m.totals.avgMs === 1000);
check('average time to first token over samples', m.totals.avgTtftMs === 300);
check('tokens summed', m.totals.tokensIn === 700 && m.totals.tokensOut === 350 && m.series[0].tokens === 1050);
check('unique users with answers', m.totals.uniqueUsers === 2);
check('users at limit', m.totals.usersAtLimit === 1);
const improve = m.actions.find((a) => a.action === 'improve')!;
check('actions sorted, with rates', m.actions[0].action === 'improve' && improve.requests === 6 && improve.ok === 5 && improve.failed === 1 && improve.avgMs === 1000);
const free = m.tiers.find((t) => t.tier === 'free')!;
const plus = m.tiers.find((t) => t.tier === 'plus')!;
check('tiers: requests, refusals, tokens, users', free.requests === 7 && free.refused === 3 && free.tokensIn === 300 && free.users === 2 && plus.users === 1);
check('top users carry tier and tokens', m.users[0].userId === 'u1' && m.users[0].tier === 'free' && m.users[0].tokens === 450);
check('users with nothing are left out', !m.users.some((u) => u.userId === 'u3'));
check('every outcome is reported', AI_OUTCOMES.every((o) => typeof m.outcomes[o] === 'number'));

const empty = aggregateAiMetrics([{ hour: 'h', hash: {} }]);
check('empty range is all zeros', empty.totals.requests === 0 && empty.totals.successRate === 0 && empty.totals.avgMs === 0);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
