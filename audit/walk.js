import { SIDES, rowCopy, venueIndex } from '../venue/model.js';
import { arrangementWindowText, parseMoment, phaseActive, windowSpan } from '../venue/schedule.js';

function arrangementBrief(entry) {
  return { id: entry.id, title: entry.title, signId: entry.signId, side: entry.side,
    windowText: arrangementWindowText(entry) };
}

function readIndex(project, timing = null) {
  const byApproach = new Map();
  const starts = [];
  // station（安装点/来路）→ 该时刻在该面同时有效的多份借用安排
  const clashes = new Map();
  for (const sign of project.signs) {
    for (const side of SIDES) {
      const permanent = sign.faces[side];
      let face = permanent;
      let edition = null;
      let clashEntries = null;
      if (timing) {
        const active = (project.borrows ?? []).filter(entry =>
          entry.signId === sign.id && entry.side === side &&
          phaseActive(windowSpan(entry), timing.phase));
        if (active.length > 1) clashEntries = active;
        else if (active.length === 1) {
          face = active[0].plate;
          edition = { kind: 'borrow', arrangementId: active[0].id, title: active[0].title };
        }
      }
      if (clashEntries) {
        const approaches = new Set([
          ...permanent.approaches,
          ...clashEntries.flatMap(entry => entry.plate.approaches),
        ]);
        for (const from of approaches) {
          const station = sign.point + '/' + from;
          const existing = clashes.get(station) ?? [];
          clashes.set(station, [...existing, ...clashEntries.map(arrangementBrief)]);
        }
        continue;
      }
      for (const from of face.approaches) {
        let byTarget = byApproach.get(sign.point + '/' + from);
        if (!byTarget) {
          byTarget = new Map();
          byApproach.set(sign.point + '/' + from, byTarget);
        }
        for (const row of face.rows) {
          const entries = byTarget.get(row.to) ?? [];
          if (!entries.length) starts.push({ at: sign.point, from, to: row.to });
          entries.push({ sign, side, face, row, edition });
          byTarget.set(row.to, entries);
        }
      }
    }
  }
  return { byApproach, starts, clashes };
}

function run(index, points, adjacent, start) {
  const steps = [];
  const visited = new Set();
  let { at, from } = start;
  const { to } = start;
  function result(status, alternatives = [], extra = {}) {
    return { status, start, stop: { at, from }, steps, alternatives, arrangements: [], ...extra };
  }
  while (at !== to) {
    const station = at + '/' + from;
    if (visited.has(station)) return result('loop');
    visited.add(station);
    const clash = index.clashes.get(station);
    if (clash && clash.length) {
      return result('schedule-conflict', [], { arrangements: clash });
    }
    const choices = (index.byApproach.get(station)?.get(to) ?? []).map(({ sign, side, face, row, edition }) => ({
      signId: sign.id, side, rowId: row.id, at, from, arrow: row.arrow, next: face.exits[row.arrow],
      copy: rowCopy(row, points), distance: row.distance, edition: edition ?? null,
    }));
    if (!choices.length) {
      if (!steps.length) return result('unmarked');
      return result(adjacent.get(at).size === 1 ? 'wrong-door' : 'broken');
    }
    if (new Set(choices.map(choice => choice.next)).size > 1) return result('conflict', choices);
    for (const choice of choices) steps.push(choice);
    from = at;
    at = choices[0].next;
  }
  return result('arrived');
}

export function traceRoute(project, start, moment = null) {
  const { points, adjacent } = venueIndex(project);
  if (!start || !adjacent.get(start.at)?.has(start.from) || !points.has(start.to)) return null;
  const timing = parseMoment(moment);
  return run(readIndex(project, timing), points, adjacent, { at: start.at, from: start.from, to: start.to });
}

export function auditGroup(project, moment = null) {
  const timing = parseMoment(moment);
  const index = readIndex(project, timing);
  const { points, adjacent } = venueIndex(project);
  const findings = [];
  let complete = 0;
  const reportedClashStations = new Set();
  for (const start of index.starts) {
    const trace = run(index, points, adjacent, start);
    if (trace.status === 'arrived') {
      complete++;
      continue;
    }
    if (trace.status === 'schedule-conflict') {
      reportedClashStations.add(trace.stop.at + '/' + trace.stop.from);
    }
    const last = trace.steps.at(-1);
    findings.push({
      ...trace,
      focus: trace.alternatives[0] ?? last,
    });
  }
  // 时刻扫描下，每个发生重叠的牌面站点都要明确指出两份安排，即使没有路线恰好走到。
  for (const [station, arrangements] of index.clashes) {
    if (reportedClashStations.has(station)) continue;
    const [at, from] = station.split('/');
    findings.push({
      status: 'schedule-conflict',
      start: { at, from, to: null },
      stop: { at, from },
      steps: [],
      alternatives: [],
      arrangements,
      focus: undefined,
    });
  }
  return { inspected: index.starts.length, complete, findings };
}
