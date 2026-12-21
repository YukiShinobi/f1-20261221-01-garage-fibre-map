// Run against a trusted checkout of the sibling project. No network or installation.
'use strict';
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const assert = require('node:assert/strict');
const {audit} = require('./fibre');
const {investigate, simulate} = require('./evidence');
const {plan, scans, capture} = require('./example');
const cwd = process.argv[2] || '../f1-20261221-17-multicast-loss-map';
const map = audit(plan, scans[1]);

function report(budget, at) {
  const args = ['loss.py', 'sender.csv', 'wall.csv', 'garage.csv', 'factory.csv',
    '--budget-us', String(budget)];
  if (at !== null) args.push('--at-us', String(at));
  return JSON.parse(execFileSync('python3', args, {cwd, timeout: 10000}));
}

// Reference calculation for these tiny, trusted integer fixtures. Examine every
// receipt independently instead of using any ranges or per-receiver counters.
function csv(name) {
  return readFileSync(cwd + '/' + name + '.csv', 'utf8').trim().split(/\r?\n/).slice(1)
    .map(line => line.split(',').map(Number));
}
const sent = csv('sender');
const readings = new Map(plan.receivers.map(n => [n, csv(n)]));
const options = [[], ...map.cuts.map(c => c.affected)];
let trials = 0, cases = 0;
for (const budget of [0, 25, 50, 100, 180]) {
  for (const at of [250, 600, 680, null]) {
    const actual = report(budget, at);
    if (budget === 100 && at === null) assert.deepEqual(actual, capture);
    const e = investigate(map, actual);
    const due = sent.filter(([, t]) => at === null || t + budget <= at);
    assert.equal(e.due, due.length);
    assert.deepEqual([e.baseline.a, e.baseline.b], actual.redundant_pairs[0].receivers);
    if (budget === 100 && at === 600) {
      assert.deepEqual(e.incidents.at(-1).missing, ['factory', 'wall']);
    }
    if (budget === 100 && at === 680) assert.deepEqual(e.incidents.at(-1).late, ['wall']);
    for (const {a,b,normal,worst} of e.pairs) {
      const expected = options.map(down => {
        const missed = due.filter(([seq,t]) => ![a,b].some(n => !down.includes(n) &&
          readings.get(n).some(([code,time]) => code === seq && time <= t + budget))).length;
        const model = simulate(e, down).find(p => p.a === a && p.b === b);
        assert.equal(model.missed, missed);
        trials++;
        return missed;
      });
      assert.equal(expected[0], normal);
      assert.equal(Math.max(...expected), worst);
    }
    cases++;
  }
}
console.log(cases, 'real loss.py reports;', trials, 'pair/outage checks agree with raw receipts');
