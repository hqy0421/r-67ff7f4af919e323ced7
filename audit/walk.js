import { SIDES, rowCopy, venueIndex } from '../venue/model.js';

function readIndex(project) {
  const byApproach = new Map();
  const starts = [];
  for (const sign of project.signs) {
    for (const side of SIDES) {
      const face = sign.faces[side];
      for (const from of face.approaches) {
        let byTarget = byApproach.get(sign.point + '/' + from);
        if (!byTarget) {
          byTarget = new Map();
          byApproach.set(sign.point + '/' + from, byTarget);
        }
        for (const row of face.rows) {
          const entries = byTarget.get(row.to) ?? [];
          if (!entries.length) starts.push({ at: sign.point, from, to: row.to });
          entries.push({ sign, side, face, row });
          byTarget.set(row.to, entries);
        }
      }
    }
  }
  return { byApproach, starts };
}

function run(index, points, adjacent, start) {
  const steps = [];
  const visited = new Set();
  let { at, from } = start;
  const { to } = start;
  function result(status, alternatives = []) {
    return { status, start, stop: { at, from }, steps, alternatives };
  }
  while (at !== to) {
    const station = at + '/' + from;
    if (visited.has(station)) return result('loop');
    visited.add(station);
    const choices = (index.byApproach.get(station)?.get(to) ?? []).map(({ sign, side, face, row }) => ({
      signId: sign.id, side, rowId: row.id, at, from, arrow: row.arrow, next: face.exits[row.arrow],
      copy: rowCopy(row, points), distance: row.distance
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

export function traceRoute(project, start) {
  const { points, adjacent } = venueIndex(project);
  if (!start || !adjacent.get(start.at)?.has(start.from) || !points.has(start.to)) return null;
  return run(readIndex(project), points, adjacent, { at: start.at, from: start.from, to: start.to });
}

export function auditGroup(project) {
  const index = readIndex(project);
  const { points, adjacent } = venueIndex(project);
  const findings = [];
  let complete = 0;
  for (const start of index.starts) {
    const trace = run(index, points, adjacent, start);
    if (trace.status === 'arrived') {
      complete++;
      continue;
    }
    const last = trace.steps.at(-1);
    findings.push({
      ...trace,
      focus: trace.alternatives[0] ?? last
    });
  }
  return { inspected: index.starts.length, complete, findings };
}
