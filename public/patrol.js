import { api, button, card, display, download, empty, flex, label, menu, note, pane, statement, table, tag,
  textInput } from './workshop.js';

const svgNS = 'http://www.w3.org/2000/svg';

function figure(tag, props, title = null) {
  const item = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(props)) item.setAttribute(key, value);
  if (title !== null) item.textContent = title;
  return item;
}

function showMap(value, click) {
  const graphic = figure('svg', { viewBox: '-5 -7 111 118', role: 'img', 'aria-label': '巡检路线及实际标牌位置' });
  const points = new Map(value.vertices.map(point => [point.id, point]));
  for (const edge of value.edges) {
    const from = points.get(edge.a), to = points.get(edge.b);
    const kind = edge.blocked ? 'blocked' : edge.used ? 'used' : 'available';
    const line = figure('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: 'patrol-edge ' + kind });
    graphic.append(line);
  }
  for (const point of value.vertices) {
    const styles = 'patrol-vertex ' + (point.marked ? 'checked' : point.travelled ? 'passed' : 'untouched');
    const group = figure('g', { class: styles });
    group.append(figure('title', {}, point.zh + ' · ' + (point.signs.join('、') || '无实体牌')));
    group.append(figure('circle', { cx: point.x, cy: point.y, r: point.marked ? 2 : 1.45 }));
    group.append(figure('text', { x: point.x, y: point.y + 5.1, 'text-anchor': 'middle' }, point.zh));
    if (point.signs.length) group.addEventListener('click', () => click(point.signs[0], 'A'));
    graphic.append(group);
  }
  return graphic;
}

function choices(project, sites) {
  return project.edges.map(([a, b]) => [[a, b].sort().join('/'), sites.get(a) + ' ↔ ' + sites.get(b)]);
}

function renderPlan(result, sites, pick, report) {
  const totals = flex(statement('通道段数', display(result.totalHops)), statement('会路过的点位', result.regularVisits),
    statement('安排的巡检站', result.stations.length), statement('当前不可达段', result.blocked.length));
  const outline = card();
  outline.append(tag('h3', '巡检图'), showMap(result.map, pick),
    tag('p', '实线绿：计划走过。虚线橙：本次避开。点选有牌位置可返回牌面。'));
  const route = table(['巡检段', '进场点位', '目的点位', '经过', '通道数'], result.legs.map(leg => [
    leg.number, leg.fromName, leg.toName, leg.path.length ? leg.path.map(id => sites.get(id)).join(' → ') : '无可走路线',
    leg.hops ?? '不通',
  ]));
  const notes = table(['巡检顺序', '检查点', '对应实体牌', '当班状况'], result.stations.map(item => [
    item.number, item.name, item.signs.length ? flex(...item.signs.map(id => button(id, () => pick(id, 'A')))) : '无牌点',
    item.reachable ? '可连续到达' : '前面存在不可达路段',
  ]));
  const buildings = tag('details', null, { class: 'workshop-card' });
  buildings.append(tag('summary', '平面图连通区'), table(['点位', '内部通道', '牌号'], result.components.map(group => [
    group.members.map(id => sites.get(id)).join('、'), group.corridors, group.plates.join('、') || '无',
  ])));
  report.replaceChildren(totals, outline, route, notes, buildings);
}

export function showPatrol(dialog, context) {
  const project = context.project;
  const sites = new Map(project.points.map(point => [point.id, point.zh]));
  const points = [...sites.entries()];
  const available = choices(project, sites);
  const begin = menu(points, points[0][0]);
  const end = menu(points, points[0][0]);
  const here = menu(points);
  const corridor = menu(available);
  const form = tag('form');
  const stopsView = tag('div');
  const blockedView = tag('div');
  const resultView = tag('div');
  const status = tag('p', null, { role: 'status' });
  const stops = [];
  const skipped = new Set();
  const handoff = tag('div');
  const notes = new Map();
  const run = tag('button', '计算巡检路线', { type: 'submit', class: 'primary' });
  let current;
  const save = button('下载巡检计划', () => {
    if (current) download(new Blob([JSON.stringify(current, null, 2) + '\n'], { type: 'application/json' }), 'signsplit-patrol.json');
  });
  save.disabled = true;
  const add = button('添加停靠', () => {
    if (!stops.includes(here.value) && stops.length < 26) stops.push(here.value);
    selections();
  });
  const delay = button('暂不使用', () => {
    if (corridor.value && skipped.size < 30) skipped.add(corridor.value);
    selections();
  });
  form.append(flex(label('从这里进场', begin), label('从这里离场', end), label('选择巡检点', here), add),
    stopsView, flex(label('选通道', corridor), delay), blockedView, flex(run, save));
  pane(dialog, '安排馆内巡检', '按现场工作顺序巡查场馆点位并汇总要看的实体牌。');
  dialog.append(form, status, resultView, handoff);

  function dirty() {
    current = null;
    save.disabled = true;
    resultView.replaceChildren();
    handoff.replaceChildren();
    note(status, '');
  }

  function move(index, by) {
    const other = index + by;
    [stops[index], stops[other]] = [stops[other], stops[index]];
    selections();
  }

  function selections() {
    dirty();
    const items = stops.map((id, index) => {
      const up = button('前移', () => move(index, -1));
      const down = button('后移', () => move(index, 1));
      up.disabled = !index;
      down.disabled = index === stops.length - 1;
      return [index + 1, sites.get(id), flex(up, down, button('移出', () => {
        stops.splice(index, 1);
        selections();
      }))];
    });
    stopsView.replaceChildren(items.length ? table(['顺序', '巡检点', '调整'], items) : empty('添加需要巡检的停靠点。'));
    const unavailable = available.filter(([key]) => skipped.has(key)).map(([key, title]) =>
      [title, button('允许使用', () => { skipped.delete(key); selections(); })]);
    blockedView.replaceChildren(unavailable.length ? table(['本次避开的通道', '操作'], unavailable) : empty('当前使用所有通道。'));
  }

  function briefing(payload, stations) {
    const form = tag('form', null, { class: 'workshop-card' });
    const name = textInput('', 'text', { maxlength: 55, required: true });
    const now = new Date();
    const localDate = new Date(now.valueOf() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const when = textInput(localDate, 'date', { required: true });
    const contact = textInput('', 'text', { maxlength: 180 });
    const tools = textInput('', 'text', { maxlength: 160, placeholder: '卷尺、安全袖章' });
    const send = tag('button', '下载当班巡检单', { type: 'submit', class: 'primary' });
    form.append(tag('h3', '当班巡检单'), flex(label('巡检员', name), label('日期', when),
      label('联络提示', contact), label('物件（逗号分隔）', tools)),
    table(['巡检点', '要核对的事'], stations.map(item => {
      const instruction = textInput(notes.get(item.point) ?? '', 'text', { 'aria-label': item.name + ' 核对事项', maxlength: 140 });
      instruction.addEventListener('input', () => notes.set(item.point, instruction.value));
      return [item.name, instruction];
    })), send);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!current || current.blocked.length) return;
      const observed = current;
      const info = { lead: name.value, date: when.value, notes: contact.value,
        supplies: tools.value.split(/[,，]/u).map(item => item.trim()).filter(Boolean),
        instructions: stations.map(item => ({ id: item.point, note: notes.get(item.point) ?? '' })) };
      send.disabled = true;
      try {
        const file = await api('/api/patrol/sheet', 'POST', { project, patrol: payload, info }, 'blob');
        if (current === observed && form.isConnected && dialog.open) download(file, 'signsplit-patrol-sheet.html');
      } catch (error) {
        if (current === observed && form.isConnected) note(status, error.message, true);
      } finally {
        send.disabled = false;
      }
    });
    return form;
  }

  form.addEventListener('input', event => {
    if ([begin, end].includes(event.target)) dirty();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    run.disabled = true;
    const patrol = { entry: begin.value, exit: end.value, stops: stops.slice(), skip: [...skipped] };
    try {
      const observed = await api('/api/patrol', 'POST', { project, patrol });
      if (!dialog.open || !status.isConnected || patrol.entry !== begin.value || patrol.exit !== end.value ||
        patrol.stops.join() !== stops.join() || patrol.skip.join() !== [...skipped].join()) return;
      current = observed;
      renderPlan(observed, sites, (sign, side) => { dialog.close(); context.jump(sign, side); }, resultView);
      save.disabled = observed.blocked.length > 0;
      handoff.replaceChildren(...(observed.blocked.length ? [] : [briefing(patrol, observed.stations)]));
      note(status, observed.blocked.length ? '有巡检路段无法连通，先调整避开通道或停靠顺序。' : '可以按给出的顺序进场巡检。', Boolean(observed.blocked.length));
    } catch (error) {
      if (dialog.open && status.isConnected) note(status, error.message, true);
    } finally {
      run.disabled = false;
    }
  });
  selections();
}
