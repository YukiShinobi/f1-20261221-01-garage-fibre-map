// Consume the multicast loss map's report. No packet parsing or network access here.
const Evidence = (() => {
  'use strict';
  const {check, whole, audit} = typeof module === 'undefined' ? Fibre : require('./fibre.js');
  const same = (a, b) => a.length === b.length && a.every(v => b.includes(v));

  function expand(rows, receivers, modulus, due) {
    check(Array.isArray(rows), 'Expected gap ranges');
    const table = new Map();
    for (const row of rows) {
      const {first, last, count, affected} = row;
      whole(first, 'first', modulus - 1);
      whole(last, 'last', modulus - 1);
      whole(count, 'count', due);
      check(count && (first + count - 1) % modulus === last, 'Invalid wrapped range');
      check(Array.isArray(affected) && affected.length && affected.length <= receivers.length &&
        new Set(affected).size === affected.length && affected.every(n => receivers.includes(n)),
        'Unknown or duplicate receiver in range');
      for (let offset = 0; offset < count; offset++) {
        const seq = (first + offset) % modulus;
        check(!table.has(seq), 'Overlapping ranges');
        table.set(seq, affected);
      }
    }
    check(table.size <= due, 'More gaps than due packets');
    return table;
  }

  function validate(report, names) {
    const {modulus, due, at_us, budget_us, receivers, input_sha256} = report;
    whole(modulus, 'modulus', 65536);
    whole(due, 'due', modulus);
    check(modulus > 1 && due > 0, 'Need at least one due packet and a valid modulus');
    whole(budget_us, 'budget_us');
    if (at_us !== null) {
      whole(at_us, 'at_us');
      check(at_us >= budget_us, 'Snapshot predates all possible deadlines');
    }
    check(receivers && same(Object.keys(receivers), names), 'Capture and plan receivers differ');
    check(input_sha256 && Object.keys(input_sha256).length === names.length + 1 &&
      Object.values(input_sha256).every(h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)),
      'Missing or malformed provenance');
    const absent = expand(report.missing_ranges, names, modulus, due);
    const missed = expand(report.deadline_ranges, names, modulus, due);
    // Every observed gap must fit a single consecutive, possibly wrapping sender window.
    const keys = [...missed.keys()];
    if (keys.length) {
      const start = keys[0];
      let prev = -1;
      for (const key of keys) {
        const offset = (key - start + modulus) % modulus;
        check(offset > prev && offset < due, 'Gaps outside sender window or out of order');
        prev = offset;
      }
    }
    for (const [seq, lost] of absent) {
      check(lost.every(n => missed.get(seq)?.includes(n)), 'Absence without a missed deadline');
    }
    const gaps = [...missed.values()];
    for (const name of names) {
      const missing = [...absent.values()].filter(set => set.includes(name)).length;
      const late = gaps.filter(set => set.includes(name)).length - missing;
      check(receivers[name].missing === missing && receivers[name].late === late,
        'Inconsistent delivery totals for ' + name);
    }
    check(report.missing_everywhere === [...absent.values()].filter(set => set.length === names.length).length,
      'Inconsistent common loss');
    return {absent, missed};
  }

  // Exact signatures are compatible with a single cut. Supersets would also lose a witness.
  function diagnose(cuts, missing) {
    if (!missing.length) return {finding: 'late only', candidates: []};
    const candidates = cuts.filter(c => same(c.affected, missing)).map(c => c.part);
    const finding = !candidates.length ? 'no single match'
      : candidates.length === 1 ? 'one match' : 'ambiguous';
    return {finding, candidates};
  }

  function investigate(audit, report) {
    check(audit.ready, 'Resolve the patch and optical holds before combining evidence');
    const names = Object.keys(audit.routes).sort();
    const {absent, missed} = validate(report, names);
    const incidents = [];
    for (const [seq, affected] of missed) {
      const missing = absent.get(seq) || [];
      const late = affected.filter(n => !missing.includes(n));
      const previous = incidents.at(-1);
      if (previous && (previous.last + 1) % report.modulus === seq &&
          same(previous.missing, missing) && same(previous.late, late)) {
        previous.last = seq;
        previous.count++;
      } else {
        incidents.push({first: seq, last: seq, count: 1, missing, late,
          ...diagnose(audit.cuts, missing)});
      }
    }
    const singles = Object.fromEntries(names.map(n => [n, report.receivers[n].missing + report.receivers[n].late]));
    const pairs = [];
    for (const [i, a] of names.entries()) {
      for (const b of names.slice(i + 1)) {
        const normal = incidents.reduce((total, row) => {
          const failed = [...row.missing, ...row.late];
          return total + (failed.includes(a) && failed.includes(b) ? row.count : 0);
        }, 0);
        const shared = audit.cuts.filter(c => c.affected.includes(a) && c.affected.includes(b)).map(c => c.part);
        const worst = shared.length ? report.due : Math.max(singles[a], singles[b]);
        pairs.push({a, b, normal, shared, worst});
      }
    }
    // Keep ties reproducible in the same name order as the loss map.
    const baseline = pairs.slice().sort((a,b) => a.normal - b.normal)[0];
    pairs.sort((a,b) => a.worst - b.worst || a.normal - b.normal);
    return {due: report.due, budget_us: report.budget_us, at_us: report.at_us,
      input_sha256: report.input_sha256, incidents, singles, pairs, baseline};
  }

  function simulate(evidence, affected) {
    return evidence.pairs.map(({a, b, normal}) => {
      const alive = [a,b].filter(n => !affected.includes(n));
      const missed = alive.length === 2 ? normal : alive.length ? evidence.singles[alive[0]] : evidence.due;
      return {a, b, alive, missed, additional: missed - normal};
    });
  }

  // An observation belongs to one wiring state. Never carry it across a repatch.
  function review(data) {
    check(data && Array.isArray(data.scans) && data.scans.length && data.scans.length <= 20,
      'Supply 1–20 scans');
    const audits = data.scans.map(s => audit(data.plan, s));
    check(new Set(audits.map(r => r.scan)).size === audits.length, 'Duplicate scan ID');
    let evidence = null;
    if (data.capture != null || data.capture_scan != null) {
      const target = audits.find(r => r.scan === data.capture_scan);
      check(target && data.capture && typeof data.capture === 'object', 'Bind capture to one scan ID');
      evidence = investigate(target, data.capture);
    }
    return audits.map(result => ({audit: result, evidence: result.scan === data.capture_scan ? evidence : null}));
  }

  return {investigate, simulate, review};
})();
if (typeof module !== 'undefined') module.exports = Evidence;
