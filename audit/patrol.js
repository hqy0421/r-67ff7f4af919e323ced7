import { findComponents, pathBetween, routeChoices, workMap } from '../venue/concourse.js';

export function planPatrol(project, input) {
  const options = routeChoices(project, input);
  const { graph, points, mounted, entry, exit, checkpoints, omitted } = options;
  const beats = [entry, ...checkpoints, exit];
  const visited = [];
  const legs = [];
  const blocked = [];
  for (let index = 1; index < beats.length; index++) {
    const from = beats[index - 1];
    const to = beats[index];
    const path = pathBetween(graph, from, to);
    const titles = { from, to, fromName: points.get(from).zh, toName: points.get(to).zh };
    if (path === null) {
      blocked.push({ ...titles, number: index });
      legs.push({ ...titles, number: index, path: [], hops: null });
      continue;
    }
    legs.push({ ...titles, number: index, path, hops: path.length - 1 });
    for (const [step, id] of path.entries()) {
      if (step === 0 && visited.at(-1) === id) continue;
      visited.push(id);
    }
  }
  const stations = checkpoints.map((id, index) => ({
    point: id, name: points.get(id).zh, number: index + 1,
    signs: (mounted.get(id) ?? []).map(sign => sign.id),
    reachable: legs.slice(0, index + 1).every(leg => leg.hops !== null),
  }));
  const model = workMap(project, checkpoints);
  const traversed = new Set();
  for (const leg of legs) {
    for (let i = 1; i < leg.path.length; i++) traversed.add([leg.path[i - 1], leg.path[i]].sort().join('/'));
  }
  for (const edge of model.edges) {
    const key = [edge.a, edge.b].sort().join('/');
    edge.used = traversed.has(key);
    edge.blocked = omitted.includes(key);
  }
  for (const item of model.vertices) item.travelled = visited.includes(item.id);
  return {
    entry, exit, legs, stations, blocked, map: model,
    totalHops: blocked.length ? null : legs.reduce((sum, part) => sum + part.hops, 0),
    regularVisits: [...new Set(visited)].length,
    components: findComponents(project),
  };
}

export function tabulateFindings(project, audit, layout) {
  const points = new Map(project.points.map(item => [item.id, item.zh]));
  const signs = new Map(project.signs.map(item => [item.id, item.point]));
  const tally = new Map(project.signs.map(item => [item.id, { id: item.id,
    point: item.point, label: points.get(item.point), visits: 0, routes: [], plates: [], pressure: 0 }]));
  for (const item of audit.findings) {
    const focused = new Map();
    for (const row of [...item.steps, ...item.alternatives]) {
      const key = row.signId + '/' + row.side + '/' + row.rowId;
      focused.set(key, row);
    }
    const touched = new Map();
    for (const row of focused.values()) {
      if (!signs.has(row.signId)) continue;
      const rows = touched.get(row.signId) ?? [];
      rows.push({ side: row.side, row: row.rowId, heading: row.copy.zh, exit: points.get(row.next) });
      touched.set(row.signId, rows);
    }
    for (const [id, rows] of touched) {
      const record = tally.get(id);
      record.visits++;
      record.routes.push({ start: item.start, status: item.status, route: points.get(item.start.from) + ' → ' +
        points.get(item.start.to), rows, stop: points.get(item.stop.at) });
    }
  }
  for (const face of layout) {
    const tallyRow = tally.get(face.signId);
    if (!tallyRow) continue;
    const warnings = face.rows.flatMap(row => row.violations.map(issue => ({ issue, name: row.copy.zh, row: row.id })));
    tallyRow.plates.push({ side: face.side, warnings,
      width: face.width, height: face.height, textRoom: face.copyWidth, rows: face.rows.length });
    tallyRow.pressure += warnings.length;
  }
  return [...tally.values()].sort((a, b) => b.visits + b.pressure - a.visits - a.pressure || a.id.localeCompare(b.id));
}
