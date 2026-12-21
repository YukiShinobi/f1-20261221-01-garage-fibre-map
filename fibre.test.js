'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {audit, compare} = require('./fibre');
const {investigate, simulate} = require('./evidence');
const {plan, scans, capture} = require('./example');
const [early, final] = scans.map(s => audit(plan, s));
const evidence = investigate(final, capture);

test('crossed ports form one work group and a missing lead stays separate', () => {
  assert.deepEqual(early.groups, [['F03', 'F04'], ['F05']]);
  assert.deepEqual(early.checks[2].blockedBy, [{port: 'edge.01', tag: 'F04'}]);
  assert.equal(early.routes.wall.ready, false);
  assert.throws(() => investigate(early, capture), /holds/);
});

test('a spare sitting in the missing lead’s port joins its review', () => {
  const s = structuredClone(scans[0]);
  s.readings.push(['SPARE', 'feed.02', 'desk.01', 0]);
  const result = audit(plan, s);
  assert.deepEqual(result.groups[1], ['F05', 'SPARE']);
  assert.equal(result.checks.at(-1).status, 'unexpected');
});

test('a three-way patch rotation groups by port dependency, independent of row order', () => {
  const s = structuredClone(scans[1]);
  const [a,b,c] = s.readings.slice(-3);
  [a[2], b[2], c[2]] = [b[2], c[2], a[2]];
  s.readings.reverse();
  assert.deepEqual(audit(plan, s).groups, [['F03','F04','F05']]);
});

test('a panel consumes margin and a switch regenerates the signal', () => {
  assert.equal(early.routes.garage.spans[0].margin_mdb, -250);
  assert.deepEqual(final.routes.garage.spans.map(s => s.margin_mdb), [650, 1190]);
  assert.equal(final.ready, true); // F02 scanned in reverse
  const s = structuredClone(scans[1]);
  s.readings[1][3] = 1300;
  assert.equal(audit(plan, s).ready, true);
  s.readings[1][3]++;
  assert.equal(audit(plan, s).ready, false);
});

test('missing measurements suppress the whole span but retain the independent path', () => {
  const s = structuredClone(scans[1]);
  s.readings[1][3] = null;
  const result = audit(plan, s);
  assert.equal(result.routes.factory.spans[0].margin_mdb, null);
  assert.equal(result.routes.garage.ready, false);
  assert.equal(result.routes.wall.ready, true);
  assert.equal(result.ready, false);
});

test('wrong plan, conflicting occupancy, bad units and duplicate tags fail closed', () => {
  for (const change of [s => s.plan = 'FP2', s => s.readings.push(['X','feed.02','test.in',10]),
    s => s.readings.push(s.readings[0]), s => s.readings[1][3] = 0.75,
    s => s.readings[0][3] = -1, s => s.readings[0][3] = '100']) {
    const s = structuredClone(scans[1]);
    change(s);
    assert.throws(() => audit(plan, s));
  }
});

test('cycles, unreachable fanouts, reused sockets and passive budget resets are rejected', () => {
  for (const change of [p => p.leads[0].from = 'edge.03', p => p.leads[1].from = 'nowhere.out',
    p => p.leads[2].from = 'edge.02', p => p.leads[1].budget_mdb = 3000,
    p => p.leads[2].to = 'garage.rx2', p => p.receivers.push('feed'),
    p => p.leads[4].to = 'wall.rx.3', p => p.leads[4].budget_db = 1.5]) {
    const p = structuredClone(plan);
    change(p);
    assert.throws(() => audit(p, scans[1]));
  }
});

test('scan delta records regressions as well as restorations without altering the old result', () => {
  assert.deepEqual(compare(early, final).map(r => r.status), Array(3).fill('restored'));
  assert.equal(compare(final, early)[2].status, 'regressed');
  assert.deepEqual(early, audit(plan, scans[0]));
  assert.throws(() => compare(final, final));
});

test('a single tray can defeat physically separate switches and lead IDs', () => {
  const p = structuredClone(plan);
  p.leads.at(-1).tray = 'north';
  const result = audit(p, scans[1]);
  assert.deepEqual(result.cuts.find(c => c.part === 'tray/north').affected, plan.receivers);
  const e = investigate(result, capture);
  assert.ok(e.pairs.every(p => p.worst === 7));
  assert.deepEqual(e.incidents.find(r => r.first === 0).candidates, ['tray/north']);
});

test('lead outage removes both downstream copies even if their historical losses differ', () => {
  const affected = final.cuts.find(c => c.part === 'lead/F01').affected;
  const sim = simulate(evidence, affected);
  assert.deepEqual(sim.map(r => r.missed), [4, 4, 7]);
  assert.deepEqual(sim[0].alive, ['wall']);
  assert.equal(sim.at(-1).additional, 6);
  assert.equal(evidence.baseline.b, 'garage');
  assert.equal(evidence.pairs[0].b, 'wall');
  assert.deepEqual(simulate(evidence, []).map(r => r.additional), [0,0,0]);
});

test('do not blame a common cable for a late witness or invent a local cause for a global gap', () => {
  const two = evidence.incidents.find(r => r.first === 2);
  assert.deepEqual(two.late, ['wall']);
  assert.deepEqual(two.missing, ['factory']);
  assert.deepEqual(two.candidates, ['lead/F03', 'tray/return', 'device/factory']);
  assert.equal(evidence.incidents.find(r => r.first === 0).finding, 'no single match');
});

test('bad provenance, mixed receivers, overlapping or impossible ranges never produce a rank', () => {
  for (const change of [c => c.due = 0, c => delete c.input_sha256['wall.csv'],
    c => c.receivers.desk = c.receivers.wall, c => c.deadline_ranges[0].last = 1,
    c => c.deadline_ranges.push(c.deadline_ranges[0]), c => c.missing_ranges[0].affected = ['wall'],
    c => c.deadline_ranges.reverse(), c => c.receivers.wall.missing++, c => c.modulus = 2**32,
    c => c.deadline_ranges[0].affected.push('garage'), c => c.missing_everywhere++]) {
    const c = structuredClone(capture);
    change(c);
    assert.throws(() => investigate(final, c));
  }
});

test('a wrapped burst separates absent and late-only groups across sequence zero', () => {
  const c = structuredClone(capture);
  c.deadline_ranges = [{first:65535,last:1,count:3,affected:['wall']}];
  c.missing_ranges = [{first:65535,last:0,count:2,affected:['wall']}];
  c.missing_everywhere = 0;
  c.receivers = {garage:{missing:0,late:0},factory:{missing:0,late:0},wall:{missing:2,late:1}};
  const rows = investigate(final, c).incidents;
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].last, 0);
  assert.equal(rows[1].finding, 'late only');
});

test('the same route names cannot silently transfer evidence between scans', () => {
  const {review} = require('./evidence');
  const data = structuredClone(require('./example'));
  data.scans.push({...data.scans[1], id:'next'});
  assert.deepEqual(review(data).map(r => !!r.evidence), [false,true,false]);
  data.capture_scan = 'arrival';
  assert.throws(() => review(data), /holds/);
  data.capture_scan = 'stale';
  assert.throws(() => review(data), /Bind/);
  delete data.capture_scan;
  delete data.capture;
  assert.equal(review(data)[1].evidence, null);
  data.scans[2].id = 'repatch';
  assert.throws(() => review(data), /Duplicate/);
});
