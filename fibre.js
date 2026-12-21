// The same pure functions run in a local browser and in Node tests.
const Fibre = (() => {
  'use strict';

  function check(ok, message) {
    if (!ok) throw new Error(message);
  }

  function whole(n, where, max = Number.MAX_SAFE_INTEGER) {
    check(Number.isSafeInteger(n) && n >= 0 && n <= max, 'Invalid integer for ' + where);
    return n;
  }

  function id(name) {
    check(typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(name), 'Invalid identifier');
    return name;
  }

  function socket(s) {
    check(typeof s === 'string' && s.split('.').length === 2, 'Use device.port');
    return s.split('.').map(id)[0];
  }

  function fields(obj, required, optional = []) {
    check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
      required.every(k => Object.hasOwn(obj, k)) &&
      Object.keys(obj).every(k => required.includes(k) || optional.includes(k)),
      'Expected fields ' + required.join(', ') + (optional.length ? ' with optional ' + optional.join(', ') : ''));
  }

  function unique(set, value, kind) {
    check(!set.has(value), 'Repeated ' + kind + ' ' + value);
    set.add(value);
  }

  function build(plan) {
    fields(plan, ['id', 'receivers', 'passive_mdb', 'leads']);
    id(plan.id);
    const {receivers, leads, passive_mdb: passive} = plan;
    check(Array.isArray(receivers) && receivers.length >= 2 && receivers.length <= 16 &&
      new Set(receivers.map(id)).size === receivers.length, 'Expected 2–16 distinct receivers');
    check(Array.isArray(leads) && leads.length > 0 && leads.length <= 256, 'Expected 1–256 leads');
    check(passive && typeof passive === 'object' && !Array.isArray(passive), 'Invalid passive_mdb');
    const incoming = new Map(), outputs = new Map(), ports = new Set(), tags = new Set();
    for (const link of leads) {
      fields(link, ['tag', 'from', 'to', 'tray'], ['budget_mdb']);
      const from = socket(link.from), to = socket(link.to);
      unique(tags, id(link.tag), 'lead');
      unique(ports, link.from, 'port');
      unique(ports, link.to, 'port');
      id(link.tray);
      check(to !== 'feed' && !incoming.has(to), 'Invalid or multiple inputs to ' + to);
      check(!receivers.includes(from), 'Receiver cannot forward ' + from);
      if (Object.hasOwn(passive, from)) {
        check(!Object.hasOwn(link, 'budget_mdb'), 'Passive panels cannot reset the budget');
      } else {
        whole(link.budget_mdb, link.tag + ' budget_mdb', 1000000);
      }
      incoming.set(to, link);
      outputs.set(from, (outputs.get(from) || 0) + 1);
    }
    for (const [name, loss] of Object.entries(passive)) {
      check(incoming.has(name) && outputs.get(name) === 1, 'Panel needs one input and one output');
      whole(loss, name + ' passive_mdb', 1000000);
    }
    const used = new Set(), routes = new Map();
    for (const receiver of receivers) {
      const path = [], visited = new Set();
      check(receiver !== 'feed', 'Source cannot be a receiver');
      for (let node = receiver; node !== 'feed';) {
        unique(visited, node, 'device on path (cycle)');
        const link = incoming.get(node);
        check(link, 'No feed path to ' + node);
        used.add(link.tag);
        path.unshift(link);
        node = socket(link.from);
      }
      routes.set(receiver, path);
    }
    check(used.size === leads.length, 'Unused or cyclic part of plan');
    return routes;
  }

  function reconcile(plan, scan) {
    fields(scan, ['id', 'plan', 'readings']);
    id(scan.id);
    check(scan.plan === plan.id, 'Wrong patch plan revision');
    check(Array.isArray(scan.readings) && scan.readings.length <= 512, 'Invalid readings list');
    const byTag = new Map(), occupied = new Map();
    for (const row of scan.readings) {
      check(Array.isArray(row) && row.length === 4, 'Expected [tag, end, end, loss_mdb]');
      const [tag, a, b, loss] = row;
      check(!byTag.has(id(tag)), 'Repeated scan for ' + tag);
      for (const port of [a, b]) {
        socket(port);
        check(!occupied.has(port), 'Two readings occupy ' + port);
        occupied.set(port, tag);
      }
      if (loss !== null) whole(loss, tag + ' loss_mdb', 1000000);
      byTag.set(tag, row);
    }
    const checks = new Map();
    for (const {tag, from, to} of plan.leads) {
      const row = byTag.get(tag);
      const expected = [from, to];
      const actual = row ? row.slice(1, 3) : [];
      const status = !row ? 'absent' : !expected.every(p => actual.includes(p)) ? 'mispatch'
        : row[3] === null ? 'unmeasured' : 'matched';
      const blockedBy = expected.filter(p => occupied.has(p) && occupied.get(p) !== tag)
        .map(port => ({port, tag: occupied.get(port)}));
      checks.set(tag, {tag, expected, actual, status, blockedBy, loss_mdb: row?.[3] ?? null});
      byTag.delete(tag);
    }
    for (const [tag, a, b, loss_mdb] of byTag.values()) {
      checks.set(tag, {tag, expected: [], actual: [a, b], status: 'unexpected', blockedBy: [], loss_mdb});
    }
    return checks;
  }

  // Loss accumulates through passive panels. Only an active transmitter starts a new span.
  function trace(path, checks, passive) {
    const spans = [], domains = new Set();
    let span;
    for (const link of path) {
      const from = socket(link.from), to = socket(link.to);
      if (Object.hasOwn(passive, from)) {
        span.loss_mdb += passive[from];
      } else {
        span = {from: link.from, tags: [], budget_mdb: link.budget_mdb, loss_mdb: 0, holds: []};
        spans.push(span);
      }
      const result = checks.get(link.tag);
      span.tags.push(link.tag);
      span.to = link.to;
      if (result.status === 'matched') span.loss_mdb += result.loss_mdb;
      else span.holds.push(link.tag + ' ' + result.status);
      domains.add('lead/' + link.tag);
      domains.add('tray/' + link.tray);
      domains.add('device/' + to);
    }
    for (const s of spans) {
      if (s.holds.length) s.loss_mdb = null;
      s.margin_mdb = s.loss_mdb === null ? null : s.budget_mdb - s.loss_mdb;
      if (s.margin_mdb < 0) s.holds.push('over budget at ' + s.to);
    }
    return {spans, domains: [...domains], ready: spans.every(s => !s.holds.length)};
  }

  // Leads competing for a port belong in the same review, even in a three-way swap.
  function conflicts(checks) {
    const peers = new Map();
    for (const c of checks.values()) {
      if (['absent', 'mispatch', 'unexpected'].includes(c.status)) peers.set(c.tag, new Set());
    }
    for (const c of checks.values()) {
      for (const {tag} of c.blockedBy) {
        peers.get(c.tag).add(tag);
        peers.get(tag).add(c.tag);
      }
    }
    const groups = [];
    for (const tag of peers.keys()) {
      const group = new Set([tag]);
      for (const t of group) {
        for (const other of peers.get(t)) group.add(other);
        peers.delete(t);
      }
      groups.push([...group].sort());
    }
    return groups;
  }

  function audit(plan, scan) {
    const paths = build(plan), checks = reconcile(plan, scan);
    const routes = Object.fromEntries([...paths].map(([name, path]) =>
      [name, trace(path, checks, plan.passive_mdb)]));
    const cuts = new Map();
    for (const [name, route] of Object.entries(routes)) {
      for (const part of route.domains) {
        if (!cuts.has(part)) cuts.set(part, []);
        cuts.get(part).push(name);
      }
    }
    return {plan: plan.id, scan: scan.id, checks: [...checks.values()], groups: conflicts(checks), routes,
      ready: [...checks.values()].every(c => c.status === 'matched') &&
        Object.values(routes).every(r => r.ready),
      cuts: [...cuts].map(([part, affected]) => ({part, affected}))};
  }

  function compare(before, after) {
    check(before.plan === after.plan && before.scan !== after.scan, 'Need distinct scans of the same revision');
    const changed = [];
    for (const [name, route] of Object.entries(after.routes)) {
      const old = before.routes[name];
      const issues = r => r.spans.flatMap(s => s.holds);
      changed.push({name, status: old.ready === route.ready ? (old.ready ? 'still ready' : 'still held')
        : route.ready ? 'restored' : 'regressed', before: issues(old), after: issues(route)});
    }
    return changed;
  }

  return {audit, compare, check, whole};
})();
if (typeof module !== 'undefined') module.exports = Fibre;
