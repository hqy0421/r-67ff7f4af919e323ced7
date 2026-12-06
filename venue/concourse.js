import { InvalidProject, venueIndex } from './model.js';

export function edgeKey(a, b) {
  return [a, b].sort().join('/');
}

export function physicalGraph(project) {
  const { points, adjacent, mounted } = venueIndex(project);
  const graph = new Map([...adjacent].map(([at, neighbors]) => [at, [...neighbors].sort()]));
  return { points, graph, mounted, keys: new Set(project.edges.map(([a, b]) => edgeKey(a, b))) };
}

function verifyEntries(values, expected, label, maximum) {
  if (!Array.isArray(values) || values.length > maximum || values.some(item => !expected.has(item)) ||
      new Set(values).size !== values.length) {
    throw new InvalidProject(label + '包含无效或重复值。');
  }
  return values;
}

export function routeChoices(project, model) {
  const graph = physicalGraph(project);
  if (!model || !graph.points.has(model.entry) || !graph.points.has(model.exit)) {
    throw new InvalidProject('巡检的进场和离场必须是场馆点位。');
  }
  const checkpoints = verifyEntries(model.stops, graph.points, '巡检站点', 26);
  const omitted = verifyEntries(model.skip, graph.keys, '暂不使用通道', 30);
  if (!checkpoints.length) throw new InvalidProject('至少设置一个巡检站点。');
  const omittedSet = new Set(omitted);
  const full = new Map([...graph.graph].map(([at, neighbors]) =>
    [at, neighbors.filter(neighbor => !omittedSet.has(edgeKey(at, neighbor)))]));
  return { ...graph, graph: full, entry: model.entry, exit: model.exit, checkpoints, omitted };
}

export function pathBetween(graph, from, to) {
  const frontier = [from];
  const prior = new Map([[from, null]]);
  for (let index = 0; index < frontier.length && !prior.has(to); index++) {
    const head = frontier[index];
    for (const linked of graph.get(head)) {
      if (prior.has(linked)) continue;
      prior.set(linked, head);
      frontier.push(linked);
    }
  }
  if (!prior.has(to)) return null;
  const path = [];
  for (let at = to; at !== null; at = prior.get(at)) path.push(at);
  return path.reverse();
}

export function workMap(project, locations = [], route = []) {
  const { points, mounted } = physicalGraph(project);
  const marked = new Set(locations);
  const travelled = new Set();
  for (let i = 1; i < route.length; i++) travelled.add(edgeKey(route[i - 1], route[i]));
  const routePoints = new Set(route);
  return {
    vertices: [...points.values()].map(value => ({
      ...value, marked: marked.has(value.id), travelled: routePoints.has(value.id),
      signs: (mounted.get(value.id) ?? []).map(sign => sign.id),
    })),
    edges: project.edges.map(([a, b]) => ({ a, b, used: travelled.has(edgeKey(a, b)) })),
  };
}

export function findComponents(project) {
  const { points, graph, mounted } = physicalGraph(project);
  const unresolved = new Set(points.keys());
  const groups = [];
  while (unresolved.size) {
    const first = unresolved.values().next().value;
    const members = [first];
    unresolved.delete(first);
    let linkedEnds = 0;
    for (let offset = 0; offset < members.length; offset++) {
      const here = members[offset];
      linkedEnds += graph.get(here).length;
      for (const neighbor of graph.get(here)) {
        if (!unresolved.delete(neighbor)) continue;
        members.push(neighbor);
      }
    }
    groups.push({ members, corridors: linkedEnds / 2,
      plates: members.flatMap(id => mounted.get(id) ?? []).map(item => item.id) });
  }
  return groups;
}
