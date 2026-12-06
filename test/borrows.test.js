import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { auditGroup, traceRoute } from '../audit/walk.js';
import { arrangePlateBatch, batchSheet } from '../proof/batch.js';
import { borrowReport, borrowSheet } from '../proof/borrows.js';
import { printSheet, signProofs } from '../proof/layout.js';
import {
  findOverlaps, parseMoment, phaseActive, windowSpan,
} from '../venue/schedule.js';
import { validateProject } from '../venue/model.js';
import { createApp } from '../web/server.js';

const raw = await readFile(new URL('../venue/cloud-gallery.json', import.meta.url), 'utf8');
const fresh = () => validateProject(JSON.parse(raw));
// 正门路线：外广场 → 主门厅(F-01/A) → 中央廊口(C-02/A) → 回廊转角(A-03/A) → 陶艺教室
const route = { at: 'foyer', from: 'plaza', to: 'studio' };
const SAT_NOON = '2026-12-05T14:00';   // 周六，周末市集窗口内
const SUN_NOON = '2026-12-06T14:00';   // 周日，仍在窗口内（深夜过零点前）
const MON_MIDNIGHT = '2026-12-07T00:00'; // 周一 00:00 交还整点（半开区间端点）
const MON_MORNING = '2026-12-07T10:00';

function sundayFair() {
  return {
    id: 'borrow-sunday-fair',
    title: '周日手作市集',
    signId: 'C-02',
    side: 'A',
    startWeekday: 0,
    startTime: '10:00',
    endWeekday: 0,
    endTime: '18:00',
    note: '周日白天叠加活动',
    plate: {
      approaches: ['foyer'],
      exits: { straight: 'bend' },
      rows: [{ id: 'sunday-craft', to: 'studio', arrow: 'straight', distance: 12,
        copyZh: '周日手作', copyEn: 'Sunday Craft' }],
    },
  };
}

async function fileInTemp(t) {
  const directory = await mkdtemp(join(tmpdir(), 'signsplit-borrow-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'project.json');
}

test('weekly phase math handles cross-midnight return and half-open boundary', () => {
  const span = windowSpan({ startWeekday: 6, startTime: '09:00', endWeekday: 1, endTime: '00:00' });
  assert.equal(span.startPhase, 6 * 1440 + 9 * 60);
  assert.equal(span.endPhase, 1 * 1440 + 10080); // 周一 00:00 展开到下周相位
  assert.equal(span.length, 39 * 60);             // 周六 09:00 → 周一 00:00 共 39 小时

  assert.equal(phaseActive(span, parseMoment(SAT_NOON).phase), true);
  assert.equal(phaseActive(span, parseMoment('2026-12-05T08:59').phase), false);
  assert.equal(phaseActive(span, parseMoment('2026-12-06T23:59').phase), true);
  // 交还整点即恢复常设版：[start, end)
  assert.equal(phaseActive(span, parseMoment(MON_MIDNIGHT).phase), false);
  assert.equal(phaseActive(span, parseMoment(MON_MORNING).phase), false);

  const sameDay = windowSpan({ startWeekday: 0, startTime: '10:00', endWeekday: 0, endTime: '18:00' });
  assert.equal(sameDay.wraps, false);
  assert.equal(phaseActive(sameDay, parseMoment(SUN_NOON).phase), true);
  assert.equal(phaseActive(sameDay, parseMoment('2026-12-06T18:00').phase), false);

  assert.equal(parseMoment(null), null);
  assert.equal(parseMoment(''), null);
  assert.throws(() => parseMoment('not-a-moment'), /时刻无效/);
});

test('seed project registers the canonical 中央廊口 C-02/A weekend borrowing', () => {
  const project = fresh();
  assert.equal(project.borrows.length, 1);
  const borrow = project.borrows[0];
  assert.equal(borrow.id, 'borrow-weekend-market');
  assert.equal(borrow.signId, 'C-02');
  assert.equal(borrow.side, 'A');
  assert.equal(borrow.startWeekday, 6);
  assert.equal(borrow.startTime, '09:00');
  assert.equal(borrow.endWeekday, 1);
  assert.equal(borrow.endTime, '00:00');
  assert.ok(borrow.plate.rows.some(row => row.copyZh === '周末文创市集'));
  assert.ok(borrow.plate.rows.some(row => row.copyZh === '陶艺体验'));
  // 校验器接受种子数据（fresh 内部已 validate），并拒绝非法时段
  const bad = structuredClone(project);
  bad.borrows[0].startTime = '9:00';
  assert.throws(() => validateProject(bad), /HH:MM/);
  const weekLong = structuredClone(project);
  weekLong.borrows[0] = { ...borrow, id: 'borrow-week-long', startWeekday: 1, startTime: '00:00',
    endWeekday: 1, endTime: '00:00' };
  assert.throws(() => validateProject(weekLong), /短于一周/);
  const badApproach = structuredClone(project);
  badApproach.borrows[0].plate = structuredClone(borrow.plate);
  badApproach.borrows[0].plate.approaches = ['studio']; // studio 不与 fork 相邻
  assert.throws(() => validateProject(badApproach), /邻接通道/);
});

test('replay resolves the same moment edition along the route and restores at return', () => {
  const project = fresh();
  const atSat = traceRoute(project, route, SAT_NOON);
  const c02Sat = atSat.steps.find(step => step.signId === 'C-02');
  assert.ok(c02Sat, '路线应经过 C-02');
  assert.equal(c02Sat.edition.kind, 'borrow');
  assert.equal(c02Sat.edition.arrangementId, 'borrow-weekend-market');
  assert.equal(c02Sat.copy.zh, '陶艺体验');
  assert.equal(c02Sat.copy.en, 'Clay Workshop');
  // 前一块 F-01 没有借用安排，仍带常设版标记（edition 为 null）
  const f01 = atSat.steps.find(step => step.signId === 'F-01');
  assert.equal(f01.edition, null);

  const atSun = traceRoute(project, route, SUN_NOON);
  assert.equal(atSun.steps.find(step => step.signId === 'C-02').edition.kind, 'borrow');

  const atBoundary = traceRoute(project, route, MON_MIDNIGHT);
  const c02Boundary = atBoundary.steps.find(step => step.signId === 'C-02');
  assert.equal(c02Boundary.edition, null);
  assert.equal(c02Boundary.copy.zh, '陶艺教室'); // 常设版行印字留空，回退房间名

  const atMon = traceRoute(project, route, MON_MORNING);
  const c02Mon = atMon.steps.find(step => step.signId === 'C-02');
  assert.equal(c02Mon.edition, null);
  assert.equal(c02Mon.copy.zh, '陶艺教室');

  const noMoment = traceRoute(project, route);
  assert.equal(noMoment.steps.find(step => step.signId === 'C-02').copy.zh, '陶艺教室');
});

test('two overlapping arrangements on one face are named together in replay and audit', () => {
  const project = fresh();
  project.borrows.push(sundayFair());
  validateProject(project);

  const overlaps = findOverlaps(project.borrows);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].key, 'C-02/A');
  assert.equal(overlaps[0].first.id, 'borrow-weekend-market');
  assert.equal(overlaps[0].second.id, 'borrow-sunday-fair');
  assert.match(overlaps[0].overlapText, /周日 10:00 – 周日 18:00/);
  const titles = [overlaps[0].first.title, overlaps[0].second.title].sort();
  assert.deepEqual(titles, ['周日手作市集', '周末文创市集']);

  const clashTrace = traceRoute(project, route, SUN_NOON);
  assert.equal(clashTrace.status, 'schedule-conflict');
  assert.deepEqual(
    clashTrace.arrangements.map(item => item.id).sort(),
    ['borrow-sunday-fair', 'borrow-weekend-market'],
  );
  for (const arrangement of clashTrace.arrangements) {
    assert.match(arrangement.windowText, /每周/);
    assert.equal(arrangement.signId, 'C-02');
    assert.equal(arrangement.side, 'A');
  }

  const audit = auditGroup(project, SUN_NOON);
  const findings = audit.findings.filter(finding => finding.status === 'schedule-conflict');
  assert.ok(findings.length >= 1, '审计应包含 schedule-conflict 发现');
  for (const finding of findings) {
    assert.equal(finding.arrangements.length, 2);
    const ids = finding.arrangements.map(item => item.id).sort();
    assert.deepEqual(ids, ['borrow-sunday-fair', 'borrow-weekend-market']);
  }

  // 周六 14:00 时周日安排尚未开始：仍只裁决出种子借用版一份
  const satTrace = traceRoute(project, route, SAT_NOON);
  const c02 = satTrace.steps.find(step => step.signId === 'C-02');
  assert.equal(c02.edition.kind, 'borrow');
  assert.equal(c02.edition.arrangementId, 'borrow-weekend-market');
});

test('proofs and full proof package carry edition identity and removal hints', () => {
  const project = fresh();
  const proofs = signProofs(project, SAT_NOON);
  const borrowed = proofs.find(face => face.signId === 'C-02' && face.side === 'A');
  assert.equal(borrowed.edition.kind, 'borrow');
  assert.equal(borrowed.edition.arrangementId, 'borrow-weekend-market');
  assert.match(borrowed.svg, /周末文创市集/);
  assert.match(borrowed.svg, /陶艺体验/);

  const permanent = signProofs(project).find(face => face.signId === 'C-02' && face.side === 'A');
  assert.equal(permanent.edition.kind, 'permanent');
  assert.doesNotMatch(permanent.svg, /周末文创市集/);

  const audit = auditGroup(project, SAT_NOON);
  const full = printSheet(project, 3, proofs, audit, SAT_NOON);
  assert.match(full, /选定时刻 2026-12-05 14:00 周六/);
  assert.match(full, /时刻有效版 · 借用版《周末文创市集》/);
  assert.match(full, /装牌提示/);
  assert.match(full, /每周借用时段与装牌提示/);
  assert.match(full, /周一 00:00 交还并恢复常设版/);

  const clashProject = fresh();
  clashProject.borrows.push(sundayFair());
  validateProject(clashProject);
  const clashProofs = signProofs(clashProject, SUN_NOON);
  const clashFace = clashProofs.find(face => face.signId === 'C-02' && face.side === 'A');
  assert.equal(clashFace.clash, true);
  assert.equal(clashFace.edition.kind, 'clash');
  assert.equal(clashFace.edition.arrangements.length, 2);
  assert.match(clashFace.svg, /该时刻两份借用安排同时有效/);
});

test('borrow report and installation sheet name both arrangements and concrete removal time', () => {
  const project = fresh();
  const report = borrowReport(project, SAT_NOON);
  assert.equal(report.moment, '2026-12-05 14:00 周六');
  assert.equal(report.arrangements.length, 1);
  assert.equal(report.arrangements[0].active, true);
  assert.equal(report.arrangements[0].installAt, '2026-12-05 09:00');
  assert.equal(report.arrangements[0].removeAt, '2026-12-07 00:00');
  assert.equal(report.clashes.length, 0);

  const sheet = borrowSheet(project, SAT_NOON);
  assert.match(sheet, /每周借用装牌单/);
  assert.match(sheet, /借用时段总表/);
  assert.match(sheet, /2026-12-05 09:00/);
  assert.match(sheet, /2026-12-07 00:00/);
  assert.match(sheet, /取下交还（恢复常设版）/);
  assert.match(sheet, /周末文创市集/);
  assert.match(sheet, /装牌负责人/);

  const clashProject = fresh();
  clashProject.borrows.push(sundayFair());
  validateProject(clashProject);
  const clashReport = borrowReport(clashProject, SUN_NOON);
  assert.equal(clashReport.overlaps.length, 1);
  assert.equal(clashReport.clashes.length, 1);
  assert.equal(clashReport.clashes[0].arrangements.length, 2);
  const clashSheet = borrowSheet(clashProject, SUN_NOON);
  assert.match(clashSheet, /同一面同时有效的两份安排/);
  assert.match(clashSheet, /周末文创市集/);
  assert.match(clashSheet, /周日手作市集/);
  assert.match(clashSheet, /周日 10:00 – 周日 18:00/);
});

test('plate batch renders the moment edition and blocks clash plates', () => {
  const project = fresh();
  const model = { format: 'a3', orientation: 'landscape', offset: 10, moment: SAT_NOON,
    items: [{ id: 'C-02', side: 'A', copies: 1 }] };
  const batch = arrangePlateBatch(project, model);
  assert.equal(batch.moment, '2026-12-05 14:00 周六');
  const plate = batch.plates[0];
  assert.equal(plate.edition.kind, 'borrow');
  assert.equal(plate.clash, false);
  assert.equal(plate.warnings.length, 0); // 版面通过
  assert.equal(plate.firstPage, 1);
  assert.equal(batch.blocked, 0);
  assert.match(plate.notes[0], /借用版《周末文创市集》/);
  const html = batchSheet(batch, 12);
  assert.match(html, /出片时刻：2026-12-05 14:00 周六/);
  assert.match(html, /借用版《周末文创市集》/);
  assert.match(html, /取下时间/);

  const permanentBatch = arrangePlateBatch(project, {
    format: 'a3', orientation: 'landscape', offset: 10,
    items: [{ id: 'C-02', side: 'A', copies: 1 }],
  });
  assert.equal(permanentBatch.plates[0].edition.kind, 'permanent');
  assert.match(batchSheet(permanentBatch, 1), /未选定时刻 · 按常设版放样/);

  const mondayBatch = arrangePlateBatch(project, { ...model, moment: MON_MORNING });
  assert.equal(mondayBatch.plates[0].edition.kind, 'permanent');
  assert.match(batchSheet(mondayBatch, 1), /出片时刻：2026-12-07 10:00 周一/);

  const clashProject = fresh();
  clashProject.borrows.push(sundayFair());
  validateProject(clashProject);
  const clashBatch = arrangePlateBatch(clashProject, { ...model, moment: SUN_NOON });
  assert.equal(clashBatch.blocked, 1);
  assert.equal(clashBatch.plates[0].clash, true);
  assert.equal(clashBatch.plates[0].firstPage, null);
  assert.equal(clashBatch.plates[0].warnings.length, 2);
  assert.throws(() => batchSheet(clashBatch, 1), /尚有未通过的牌面/);
});

test('HTTP contracts: moment inspect, borrow endpoints, proof page and batch', async t => {
  const file = await fileInTemp(t);
  const server = await createApp({ file });
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const fetchAt = (path, method = 'GET', payload) => fetch(base + path, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });

  const page = await fetchAt('/');
  assert.equal(page.status, 200);
  const pageHtml = await page.text();
  assert.match(pageHtml, /data-tool="borrows"/);
  assert.match(pageHtml, /id="trace-moment"/);
  const toolAsset = await fetchAt('/borrows.js');
  assert.equal(toolAsset.status, 200);
  assert.match(await toolAsset.text(), /showBorrows/);

  const { project } = await (await fetchAt('/api/project')).json();
  assert.equal(project.borrows.length, 1);

  const inspected = await (await fetchAt('/api/inspect', 'POST',
    { project, start: route, moment: SAT_NOON })).json();
  const c02 = inspected.trace.steps.find(step => step.signId === 'C-02');
  assert.equal(c02.edition.kind, 'borrow');
  assert.equal(c02.edition.arrangementId, 'borrow-weekend-market');
  assert.equal(inspected.schedule.moment, '2026-12-05 14:00 周六');
  assert.equal(inspected.schedule.borrowCount, 1);

  const badMoment = await fetchAt('/api/inspect', 'POST', { project, start: route, moment: 'oops' });
  assert.equal(badMoment.status, 422);

  const reportResponse = await fetchAt('/api/borrows', 'POST', { project, moment: SUN_NOON });
  assert.equal(reportResponse.status, 200);
  const report = await reportResponse.json();
  assert.equal(report.arrangements[0].active, true);
  assert.equal(report.arrangements[0].removeAt, '2026-12-07 00:00');

  const sheetResponse = await fetchAt('/api/borrows/sheet', 'POST', { project, moment: SAT_NOON });
  assert.equal(sheetResponse.status, 200);
  assert.match(sheetResponse.headers.get('content-disposition'), /signsplit-borrow-sheet\.html/);
  const sheetHtml = await sheetResponse.text();
  assert.match(sheetHtml, /每周借用装牌单/);
  assert.match(sheetHtml, /2026-12-07 00:00/);
  assert.match(sheetHtml, /周末文创市集/);

  const proofResponse = await fetchAt('/proof.html?revision=0&moment=' + encodeURIComponent(SAT_NOON));
  assert.equal(proofResponse.status, 200);
  const proofHtml = await proofResponse.text();
  assert.match(proofHtml, /周末文创市集/);
  assert.match(proofHtml, /每周借用时段与装牌提示/);
  assert.match(proofHtml, /时刻有效版 · 借用版/);

  const batchResponse = await fetchAt('/api/print-batch', 'POST', {
    revision: 0,
    batch: { items: [{ id: 'C-02', side: 'A', copies: 1 }], format: 'a3', orientation: 'landscape',
      offset: 10, moment: SAT_NOON },
  });
  assert.equal(batchResponse.status, 200);
  const batchJson = await batchResponse.json();
  assert.equal(batchJson.plates[0].edition.kind, 'borrow');
  assert.equal(batchJson.plates[0].firstPage, 1);

  // 重叠工作稿通过 HTTP 排期接口返回两份安排与重叠段
  const clashProject = structuredClone(project);
  clashProject.borrows.push(sundayFair());
  const clashSheetResponse = await fetchAt('/api/borrows/sheet', 'POST',
    { project: clashProject, moment: SUN_NOON });
  assert.equal(clashSheetResponse.status, 200);
  const clashSheetHtml = await clashSheetResponse.text();
  assert.match(clashSheetHtml, /周日手作市集/);
  assert.match(clashSheetHtml, /同一面同时有效的两份安排/);
});
