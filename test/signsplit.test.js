import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { auditGroup, traceRoute } from '../audit/walk.js';
import { createApp } from '../web/server.js';
import { createStore, RevisionConflict } from '../projects/workspace.js';
import { composeFace, signProofs } from '../proof/layout.js';
import { InvalidProject, validateProject, venueIndex } from '../venue/model.js';

const raw = await readFile(new URL('../venue/cloud-gallery.json', import.meta.url), 'utf8');
const fresh = () => validateProject(JSON.parse(raw));
const fromPlaza = { at: 'foyer', from: 'plaza', to: 'studio' };

function row(project, signId, side, rowId) {
  return project.signs.find(sign => sign.id === signId).faces[side].rows.find(item => item.id === rowId);
}

async function fileInTemp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'signsplit-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'project.json');
}

test('walks the actual A faces and finds the discontinuity downstream', () => {
  const project = fresh();
  const trace = traceRoute(project, fromPlaza);
  assert.equal(trace.status, 'broken');
  assert.deepEqual(trace.stop, { at: 'library', from: 'quiet' });
  assert.deepEqual(trace.steps.map(step => [step.signId, step.side, step.next]), [
    ['F-01', 'A', 'fork'], ['C-02', 'A', 'bend'], ['A-03', 'A', 'quiet'], ['Q-06', 'B', 'library']
  ]);
  assert(auditGroup(project).findings.some(finding => finding.start.from === 'plaza' &&
    finding.start.to === 'studio' && finding.focus.signId === 'Q-06'));
  row(project, 'A-03', 'A', 'a-studio').arrow = 'straight';
  const corrected = traceRoute(project, fromPlaza);
  assert.equal(corrected.status, 'arrived');
  assert.deepEqual(corrected.steps.map(step => step.next), ['fork', 'bend', 'studio']);
});

test('front and back use their own relative arrow mappings', () => {
  const project = fresh();
  const goal = { at: 'fork', to: 'hall' };
  const front = traceRoute(project, { ...goal, from: 'foyer' });
  const back = traceRoute(project, { ...goal, from: 'bend' });
  assert.deepEqual([front.status, front.steps[0].side, front.steps[0].arrow], ['arrived', 'A', 'left']);
  assert.deepEqual([back.status, back.steps[0].side, back.steps[0].arrow], ['arrived', 'B', 'right']);
  project.signs.find(sign => sign.id === 'C-02').faces.B.approaches = ['library'];
  validateProject(project);
  assert.equal(traceRoute(project, { ...goal, from: 'bend' }).status, 'unmarked');
});

test('incompatible instructions return both source rows and a repeated approach terminates', () => {
  const project = fresh();
  const quiet = traceRoute(project, { at: 'quiet', from: 'bend', to: 'workshop' });
  assert.equal(quiet.status, 'conflict');
  assert.deepEqual(quiet.alternatives.map(step => [step.signId, step.side, step.next]), [
    ['Q-06', 'B', 'workshop'], ['Q-07', 'B', 'library']
  ]);
  const fork = project.signs.find(sign => sign.id === 'C-02');
  fork.faces.A.rows.push({ ...row(project, 'C-02', 'A', 'a-hall'), id: 'a-other-hall', arrow: 'right' });
  const trace = traceRoute(project, { at: 'fork', from: 'foyer', to: 'hall' });
  assert.equal(trace.status, 'conflict');
  assert.deepEqual(trace.alternatives.map(step => [step.rowId, step.next]), [
    ['a-hall', 'hall'], ['a-other-hall', 'library']
  ]);
  fork.faces.A.rows.pop();
  const bend = project.signs.find(sign => sign.id === 'A-03');
  bend.faces.A.exits.back = 'fork';
  row(project, 'A-03', 'A', 'a-studio').arrow = 'back';
  fork.faces.B.exits.back = 'bend';
  fork.faces.B.rows.push({ ...row(project, 'C-02', 'A', 'a-studio'), id: 'b-studio', arrow: 'back' });
  const loop = traceRoute(validateProject(project), fromPlaza);
  assert.equal(loop.status, 'loop');
  assert.deepEqual(loop.stop, { at: 'bend', from: 'fork' });
});

test('marks an unintended terminal door consistently in trace and group scan', () => {
  const project = fresh();
  row(project, 'C-02', 'A', 'a-studio').arrow = 'left';
  const trace = traceRoute(project, fromPlaza);
  assert.equal(trace.stop.at, 'hall');
  assert.equal(trace.status, 'wrong-door');
  assert(auditGroup(project).findings.some(finding => finding.status === 'wrong-door' &&
    finding.stop.at === 'hall' && finding.start.to === 'studio'));
});

test('layout applies the physical row gap and measures both scripts independently', () => {
  const project = fresh();
  const sign = project.signs[0];
  sign.height = 80;
  sign.gap = 11;
  row(project, 'F-01', 'A', 'a-studio').copyZh = '展'.repeat(40);
  row(project, 'F-01', 'A', 'a-studio').copyEn = 'Tea & Clay <room>';
  const layout = composeFace(sign, 'A', venueIndex(project).points);
  assert.deepEqual(layout.rows.map(item => item.y), [12, 52, 92]);
  assert.deepEqual(layout.rows.map(item => item.violations), [['zh-width'], ['bottom-margin'], ['bottom-margin']]);
  const proofs = signProofs(project);
  const front = proofs.find(face => face.signId === 'F-01' && face.side === 'A');
  assert.match(front.svg, /width="330mm" height="80mm"/);
  assert.match(front.svg, /Tea &amp; Clay &lt;room&gt;/);
  assert(!proofs.find(face => face.signId === 'F-01' && face.side === 'B').svg.includes('Tea'));
});

test('rejects invalid placement and concurrent stale writes; reopening retains the accepted face', async t => {
  const file = await fileInTemp(t);
  const project = fresh();
  const store = createStore({ file, seed: project });
  const invalid = fresh();
  invalid.signs[0].faces.B.approaches.push('plaza');
  await assert.rejects(store.save(invalid, 0), InvalidProject);
  project.signs[0].gap = 13;
  const [winner, loser] = await Promise.allSettled([store.save(project, 0), store.save(fresh(), 0)]);
  assert.equal(winner.status, 'fulfilled');
  assert(loser.reason instanceof RevisionConflict);
  const reopened = await createStore({ file, seed: fresh() }).open();
  assert.equal(reopened.revision, 1);
  assert.equal(reopened.project.signs[0].gap, 13);
});

test('HTTP workflow previews, saves and downloads one consistent set', async t => {
  const server = await createApp({ file: await fileInTemp(t) });
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const fetchAt = (path, method = 'GET', payload) => fetch(base + path, {
    method, body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' }
  });
  const assets = await Promise.all(['/', '/app.js', '/style.css'].map(path => fetchAt(path)));
  for (const response of assets) {
    assert.equal(response.status, 200);
    assert((await response.text()).length > 100);
  }

  const { project, revision } = await (await fetchAt('/api/project')).json();
  assert.equal(revision, 0);
  row(project, 'A-03', 'A', 'a-studio').arrow = 'straight';
  row(project, 'A-03', 'A', 'a-studio').distance = 12;
  const preview = await (await fetchAt('/api/inspect', 'POST', { project, start: fromPlaza })).json();
  assert.equal(preview.trace.status, 'arrived');
  assert.equal(preview.trace.steps.at(-1).distance, 12);
  assert.equal((await (await fetchAt('/api/project')).json()).revision, 0);
  const saved = await fetchAt('/api/project', 'PUT', { revision, project });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).revision, 1);
  const exported = await fetchAt('/proof.html?revision=1');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition'), /signsplit-r1\.html/);
  const sheet = await exported.text();
  assert.equal([...sheet.matchAll(/<section data-sign=/g)].length, project.signs.length * 2);
  assert.match(sheet, /data-sign="A-03" data-side="A"[\s\S]*↑<\/text>[\s\S]*12 m<\/text>/);
  const stale = await fetchAt('/proof.html?revision=0');
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).revision, 1);
});
