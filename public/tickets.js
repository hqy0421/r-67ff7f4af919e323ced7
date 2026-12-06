import { api, button, card, download, empty, flex, label, menu, note, optionLabel, pane, statement, table, tag, textInput } from './workshop.js';

export function showTickets(dialog, context) {
  const filters = tag('form');
  const openList = tag('div');
  const editor = card();
  const details = card();
  const output = tag('p', null, { role: 'status' });
  const needle = textInput('', 'search', { 'aria-label': '检索工单', maxlength: 75 });
  const states = ['待接单', '已接单', '已复核'];
  const seek = menu([['', '全部'], ...states.map(value => [value, value])]);
  const selected = new Set();
  const place = new Map(context.project.points.map(point => [point.id, point]));
  let opened;
  let fetching = 0;
  let going = 0;
  let busy = false;
  filters.append(flex(label('检索工单', needle), label('工单状态', seek),
    tag('button', '检索', { type: 'submit' }), button('新建工单', fresh)));
  pane(dialog, '牌面复核工单', '按现场版记录车间检查结果，附上单面返工说明。');
  dialog.append(filters, output, openList, editor, details);

  async function list() {
    const marker = ++fetching;
    const params = new URLSearchParams({ text: needle.value, stage: seek.value });
    try {
      const data = await api('/api/tickets?' + params.toString());
      if (marker !== fetching || !openList.isConnected) return;
      openList.replaceChildren(data.length ? table(['工单', '经手人', '现场版', '核对进度', '状态'],
        data.map(row => [button(row.title, () => load(row.id)), row.owner, 'R' + row.revision,
          row.checked + ' / ' + row.count, row.stage])) : empty('还没有符合条件的工单。'));
    } catch (error) {
      if (marker === fetching) note(output, error.message, true);
    }
  }

  function draftFields(ticket) {
    const title = textInput(ticket?.title, 'text', { maxlength: 75, required: true });
    const owner = textInput(ticket?.owner, 'text', { maxlength: 50, required: true });
    const description = textInput(ticket?.note, 'text', { maxlength: 220 });
    const stage = menu(states.map(value => [value, value]), ticket?.stage);
    const pieces = flex(label('工单名称', title), label('经手人', owner), label('备注', description));
    if (ticket) pieces.append(label('工单状态', stage));
    return { pieces, read: () => ({ title: title.value, owner: owner.value, note: description.value, stage: stage.value }) };
  }

  function fresh() {
    if (busy) return;
    opened = null;
    going++;
    selected.clear();
    details.replaceChildren();
    const form = tag('form');
    const controls = draftFields();
    const search = textInput('', 'search', { placeholder: '搜索要复核的牌或点位' });
    const picks = tag('div');
    const total = tag('p', '已选 0 面', { 'aria-live': 'polite' });
    const submit = tag('button', '开复核工单', { type: 'submit', class: 'primary' });
    form.append(controls.pieces, label('限定牌位', search), picks, total, submit);
    editor.replaceChildren(tag('h3', '新建复核工单'), form);

    function showChoices() {
      const query = search.value.trim().toLocaleLowerCase();
      const entries = context.project.signs.filter(sign => optionLabel(sign, place).toLocaleLowerCase().includes(query));
      const values = entries.flatMap(sign => ['A', 'B'].map(side => {
        const key = sign.id + '/' + side;
        const check = textInput(key, 'checkbox', { 'aria-label': '复核 ' + key });
        check.checked = selected.has(key);
        check.addEventListener('change', () => {
          if (check.checked) {
            if (selected.size >= 60) {
              check.checked = false;
              note(output, '每张复核工单最多选择 60 面。', true);
              return;
            }
            selected.add(key);
          } else {
            selected.delete(key);
          }
          total.textContent = '已选 ' + selected.size + ' 面';
        });
        return [optionLabel(sign, place), side, check];
      }));
      picks.replaceChildren(values.length ? table(['牌及点位', '面', '选入'], values) : empty('没有匹配的牌位。'));
    }

    search.addEventListener('input', showChoices);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (context.dirty) return note(output, '先保存手中的现场版，再按定稿生成工单。', true);
      const items = [...selected.values()].map(key => {
        const [id, side] = key.split('/');
        return { id, side };
      });
      change(() => api('/api/tickets', 'POST', { ...controls.read(), revision: context.revision, items }),
        '已开工单。');
    });
    showChoices();
  }

  function jump(item) {
    const current = context.project.signs.find(sign => sign.id === item.id && sign.point === item.point);
    const control = button(item.id + '/' + item.side, () => {
      dialog.close();
      context.jump(item.id, item.side);
    });
    control.disabled = !current;
    if (!current) control.title = '当前工作稿没有同一安装位置的标牌。';
    return control;
  }

  function rowEditor(ticket, item) {
    const form = tag('form', null, { class: 'ticket-result' });
    const result = menu(['待查', '无问题', '需返工'].map(value => [value, value]), item.result);
    const input = textInput(item.finding, 'text', { maxlength: 140, 'aria-label': item.id + '/' + item.side + ' 核对记录' });
    result.setAttribute('aria-label', item.id + '/' + item.side + ' 核对结果');
    form.append(result, input, tag('button', '登记', { type: 'submit' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      change(() => api('/api/tickets/' + ticket.id, 'PUT', { version: ticket.version,
        item: { id: item.id, side: item.side, finding: input.value, result: result.value } }),
      '已登记 ' + item.id + '/' + item.side + ' 的复核结果。');
    });
    return form;
  }

  function show(ticket) {
    opened = ticket;
    const form = tag('form');
    const meta = draftFields(ticket);
    function exportTicket(kind, file, title) {
      return button(title, async () => {
        try {
          const result = await api('/api/tickets/' + ticket.id + '/' + kind, 'GET', undefined, 'blob');
          if (output.isConnected && dialog.open && opened?.id === ticket.id) download(result, file);
        } catch (error) { note(output, error.message, true); }
      });
    }
    form.append(meta.pieces, flex(tag('button', '更新工单', { type: 'submit', class: 'primary' }),
      exportTicket('sheet', 'signsplit-review-ticket.csv', '下载工单 CSV'),
      exportTicket('print', 'signsplit-review-ticket.html', '下载签字版')));
    form.addEventListener('submit', event => {
      event.preventDefault();
      change(() => api('/api/tickets/' + ticket.id, 'PUT', { version: ticket.version, metadata: meta.read() }), '已更新工单信息。');
    });
    editor.replaceChildren(tag('h3', ticket.title), form);
    const totals = flex(statement('对照现场版', 'R' + ticket.revision), statement('工单状态', ticket.stage),
      statement('需返工', ticket.items.filter(item => item.result === '需返工').length));
    details.replaceChildren(totals, table(['牌面', '安装点', '宽 × 高 mm', '复核情况'], ticket.items.map(item => [
      jump(item), item.station, item.width + ' × ' + item.height, rowEditor(ticket, item),
    ])));
  }

  async function load(id) {
    if (busy) return;
    const marker = ++going;
    try {
      const result = await api('/api/tickets/' + id);
      if (marker !== going || !editor.isConnected || !dialog.open) return;
      show(result);
      note(output, '已打开“' + result.title + '”。');
    } catch (error) {
      if (marker === going) note(output, error.message, true);
    }
  }

  async function change(update, message) {
    if (busy) return;
    busy = true;
    going++;
    try {
      const ticket = await update();
      if (!editor.isConnected || !dialog.open) return;
      show(ticket);
      note(output, message);
      await list();
    } catch (error) {
      if (error.status === 409 && opened) note(output, '工单已在其他窗口更新，重新打开可查看实际进度。', true);
      else note(output, error.message, true);
    } finally {
      busy = false;
    }
  }

  filters.addEventListener('submit', event => { event.preventDefault(); list(); });
  fresh();
  list();
}
