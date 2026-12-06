import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planPatrol } from '../audit/patrol.js';
import { patrolSheet } from '../audit/patrol-sheet.js';
import { arrangePlateBatch, batchSheet } from '../proof/batch.js';
import { estimateFixtures } from '../proof/fixtures.js';
import { arrangeLocationTags, locationTags } from '../proof/location-tags.js';
import { createApp } from '../web/server.js';

const raw = await readFile(new URL('../venue/cloud-gallery.json', import.meta.url), 'utf8');
const project = JSON.parse(raw);

test('staff patrol respects excluded corridors and includes all prescribed stops', () => {
  const input = { entry: 'plaza', exit: 'side', stops: ['studio', 'hall'], skip: [] };
  const result = planPatrol(project, input);
  assert.equal(result.legs.length, 3);
  assert.deepEqual(result.legs[0].path, ['plaza', 'foyer', 'fork', 'bend', 'studio']);
  assert.equal(result.blocked.length, 0);
  assert(result.map.edges.some(item => item.used && item.a === 'plaza'));
  assert.equal(planPatrol(project, { ...input, skip: ['foyer/plaza'] }).legs[0].hops, null);
  const sheet = patrolSheet(project, input, { date: '2026-12-04', lead: '巡检 <员>', notes: '', supplies: ['卷尺'],
    instructions: [{ id: 'studio', note: '查回廊标牌' }] });
  assert.match(sheet, /巡检 &lt;员&gt;/u);
  assert.match(sheet, /查回廊标牌/u);
  assert.throws(() => patrolSheet(project, input, { date: '2026-02-31', lead: '巡检员', notes: '', supplies: [], instructions: [] }));
});

test('print batch keeps physical dimensions and never prints a rejected plate', () => {
  const input = { format: 'a2', orientation: 'landscape', offset: 10, items: [{ id: 'F-01', side: 'A', copies: 3 }] };
  const result = arrangePlateBatch(project, input);
  assert.equal(result.blocked, 0);
  assert.equal(result.pages, 3);
  const output = batchSheet(result, 0);
  assert.equal([...output.matchAll(/data-page=/gu)].length, 3);
  assert.match(output, /width="330mm" height="146mm"/u);
  const impossible = arrangePlateBatch(project, { ...input, format: 'a4' });
  assert.equal(impossible.blocked, 1);
  assert.throws(() => batchSheet(impossible, 0), /未通过/u);
});

test('material estimate counts one physical panel for both faces and prices reserve only once', () => {
  const options = { material: 'aluminium', thickness: 3, coatingPerM2: .1, coatedSides: 2,
    reserve: 20, spareCord: 0, priceArea: 100, priceEdge: 2, priceCoat: 10, picks: [{ id: 'F-01', quantity: 2 }] };
  const result = estimateFixtures(project, options);
  const area = 2 * .33 * .146;
  assert.equal(result.totals.boards, 2);
  assert.ok(Math.abs(result.totals.area - area) < 1e-9);
  assert.ok(Math.abs(result.totals.mass - area * 8.1) < 1e-9);
  assert.ok(Math.abs(result.totals.coating - area * .2) < 1e-9);
  assert.equal(result.totals.budgetPrice, result.totals.price * 1.2);
});

test('location labels skip used slots and print actual paper size', () => {
  const result = arrangeLocationTags(project, { paper: 'a4', copies: 2, omit: 11, ids: ['F-01', 'C-02'], heading: '交接 <旧牌>' });
  assert.equal(result.capacity, 12);
  assert.deepEqual(result.pages.map(page => page.map(label => label.number)), [[12], [1, 2, 3]]);
  const printed = locationTags(result);
  assert.match(printed, /width="210mm" height="297mm"/u);
  assert.match(printed, /交接 &lt;旧牌&gt;/u);
});

test('review tickets persist independently and prevent stale writes and premature closing', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'signsplit-ticket-test-'));
  const app = await createApp({ file: join(directory, 'venue.json') });
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const url = 'http://127.0.0.1:' + app.address().port;
  const fetchAt = (path, method = 'GET', value) => fetch(url + path, { method, body: JSON.stringify(value),
    headers: { 'content-type': 'application/json' } });
  const payload = { title: '回廊抄录复核', owner: '巡检员', items: [{ id: 'A-03', side: 'B' }], revision: 0 };
  const opened = await fetchAt('/api/tickets', 'POST', payload);
  assert.equal(opened.status, 201);
  const ticket = await opened.json();
  const path = '/api/tickets/' + ticket.id;
  const deadEnd = { version: ticket.version, metadata: { ...payload, stage: '已复核' } };
  assert.equal((await fetchAt(path, 'PUT', deadEnd)).status, 422);
  const checked = await fetchAt(path, 'PUT', { version: ticket.version,
    item: { id: 'A-03', side: 'B', result: '需返工', finding: '=1+1' } });
  assert.equal(checked.status, 200);
  assert.equal((await fetchAt(path, 'PUT', deadEnd)).status, 409);
  const detail = await (await fetchAt(path)).json();
  assert.equal(detail.items[0].result, '需返工');
  const csv = await (await fetchAt(path + '/sheet')).text();
  const printable = await (await fetchAt(path + '/print')).text();
  assert.match(csv, /"'=1\+1"/u);
  assert.match(printable, /复核员签字与日期/u);
  assert.equal((await (await fetchAt('/api/project')).json()).revision, 0);
});
