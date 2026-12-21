'use strict';

const get = id => document.getElementById(id);
const put = (id, text) => { get(id).textContent = text; };
function el(tag, text, style) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (style) node.className = style;
  return node;
}

function table(id, columns, rows) {
  const box = el('div', null, 'scroll'), grid = el('table');
  const head = grid.createTHead().insertRow();
  columns.forEach(label => head.append(el('th', label)));
  const body = grid.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    values.forEach(value => row.append(el('td', value)));
  }
  box.append(grid);
  get(id).replaceChildren(box);
}

let bundle, reviews, output;
const db = n => n === null ? 'unknown' : (n / 1000).toFixed(3);
const list = items => items.join(', ') || '—';

function diagram(audit, part) {
  const children = new Map();
  for (const link of bundle.plan.leads) {
    const parent = link.from.split('.')[0];
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(link);
  }
  function draw(name, card, off) {
    if (!children.has(name)) return card;
    const tree = el('div', null, 'tree'), root = el('div', null, 'path');
    const branches = el('div');
    root.append(card);
    for (const {tag, to, tray} of children.get(name)) {
      const child = to.split('.')[0], branch = el('div', null, 'branch');
      const lost = off || ['lead/' + tag, 'tray/' + tray, 'device/' + child].includes(part);
      const state = audit.checks.find(c => c.tag === tag).status;
      const node = el('button', null, 'node' + (lost || state !== 'matched' ? ' off' : ''));
      node.append(el('small', tag + ' · ' + tray), el('strong', child),
        el('small', lost ? 'outage' : state));
      node.title = 'Toggle loss of ' + tag;
      node.onclick = () => {
        get('cut').value = part === 'lead/' + tag ? '' : 'lead/' + tag;
        render();
        get('cut').focus();
      };
      branch.append(draw(child, node, lost));
      branches.append(branch);
    }
    tree.append(root, branches);
    return tree;
  }
  get('diagram').replaceChildren(draw('feed', el('div', 'Feed', 'node'), false));
}

function inspect(audit, delta) {
  const spans = new Map();
  for (const route of Object.values(audit.routes)) {
    for (const span of route.spans) spans.set(span.from, span);
  }
  table('spans', ['Path', 'Loss', 'Limit', 'Margin', 'Review'], [...spans.values()].map(s =>
    [s.tags.join(' + '), db(s.loss_mdb), db(s.budget_mdb), db(s.margin_mdb), list(s.holds)]));
  put('ready', audit.ready ? 'All planned leads and optical spans verified against this scan.'
    : 'Hold · inspect related tags together. ' + audit.groups.map(g => g.join(' + ')).join(' / '));
  table('checks', ['Tag', 'Planned', 'Scanned', 'State', 'Occupied by'], audit.checks.map(c =>
    [c.tag, c.expected.join(' ↔ ') || '—', c.actual.join(' ↔ ') || '—', c.status,
      list(c.blockedBy.map(b => b.port + ' → ' + b.tag))]));
  put('diff', delta.length ? 'Since previous scan · ' + delta.map(d => d.name + ' ' + d.status).join(' / ')
    : 'First scan in this bundle');
}

function delivery(evidence, simulation) {
  get('gaps').hidden = !evidence;
  if (!evidence) {
    put('recommend', bundle.capture ? 'Capture belongs to scan ' + bundle.capture_scan + '. Ranking withheld for this scan.'
      : 'No capture supplied. Physical review only.');
    get('ranking').replaceChildren();
    get('events').replaceChildren();
    return;
  }
  const {baseline, pairs, due, budget_us, at_us} = evidence;
  const pick = pairs[0], label = p => p.a + ' + ' + p.b;
  put('recommend', 'Fewest misses · ' + label(baseline) + '. Best worst case · ' + label(pick) +
    '. Worst single outage moves from ' + baseline.worst + ' to ' + pick.worst + ' missed out of ' +
    due + ' due at a ' + budget_us + ' µs budget. ' + (at_us === null ? 'Full capture.' : 'At ' + at_us + ' µs.'));
  table('ranking', ['Receivers', 'Normal misses', 'Worst misses', 'Selected outage', 'Survivors', 'Shared risks'],
    pairs.map((pair, i) => [label(pair), pair.normal, pair.worst, simulation[i].missed,
      list(simulation[i].alive), list(pair.shared)]));
  if (!evidence.incidents.length) put('events', 'All due packets reached all receivers on time.');
  else table('events', ['Sequence', 'Absent', 'Late', 'Finding', 'Compatible outages'],
    evidence.incidents.map(r => [r.count === 1 ? r.first : r.first + ' → ' + r.last,
      list(r.missing), list(r.late), r.finding, list(r.candidates)]));
}

function render() {
  const index = get('round').selectedIndex, part = get('cut').value;
  const {audit, evidence} = reviews[index];
  const affected = audit.cuts.find(c => c.part === part)?.affected || [];
  const delta = index ? Fibre.compare(reviews[index - 1].audit, audit) : [];
  const simulation = evidence ? Evidence.simulate(evidence, affected) : null;
  diagram(audit, part);
  put('status', part ? 'Planned receivers downstream of ' + part + ' · ' + list(affected)
    : 'Planned routes · Select a lead to model its loss. Optical margins are shown below.');
  inspect(audit, delta);
  delivery(evidence, simulation);
  output = {synthetic_example: bundle === example, audit, delta, evidence, outage: part || null, affected, simulation};
}

function openBundle(data) {
  reviews = Evidence.review(data);
  const results = reviews.map(r => r.audit);
  bundle = data;
  get('round').replaceChildren(...results.map(r => new Option(r.scan, r.scan)));
  get('round').selectedIndex = results.length - 1;
  get('cut').replaceChildren(new Option('No outage', ''), ...results[0].cuts.map(c => new Option(c.part, c.part)));
  put('source', (data === example ? 'Synthetic rehearsal' : 'Local bundle') + ' · Plan ' + data.plan.id);
  render();
  get('content').hidden = false;
  get('error').hidden = true;
  get('save').disabled = get('round').disabled = false;
}

let generation = 0;
get('round').onchange = get('cut').onchange = render;
get('reset').onclick = () => { generation++; openBundle(example); };
get('load').onclick = () => get('file').click();
get('file').onchange = async () => {
  const file = get('file').files[0];
  if (!file) return;
  get('file').value = '';
  const turn = ++generation;
  get('content').hidden = get('save').disabled = get('round').disabled = true;
  get('error').hidden = true;
  put('source', 'Checking file…');
  try {
    Fibre.check(file.size <= 8000000, 'Maximum bundle size is 8 MB');
    const data = JSON.parse(await file.text());
    if (generation === turn) openBundle(data);
  } catch (error) {
    if (generation !== turn) return;
    get('round').replaceChildren();
    put('source', 'No active plan');
    put('error', 'Cannot use this bundle. ' + error.message);
    get('error').hidden = false;
  }
};
get('save').onclick = () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], {type: 'application/json'}));
  a.download = output.audit.plan + '-' + output.audit.scan + '-audit.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
openBundle(example);
