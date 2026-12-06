import { api, button, display, download, empty, flex, label, menu, note, optionLabel, pane, renderSvg,
  statement, table, tag, textInput } from './workshop.js';

function pageFit(print, row) {
  const paper = print.sheet;
  const ratios = {
    sheet: paper.width / paper.height,
    left: 100 * paper.offset / paper.width,
    top: 100 * (paper.offset + 18) / paper.height,
    workWidth: 100 * paper.innerW / paper.width,
    workHeight: 100 * paper.innerH / paper.height,
  };
  const canvas = tag('div', null, { class: 'page-fit' });
  const box = tag('div', null, { 'aria-hidden': 'true' });
  const shown = tag('div', row.width + ' × ' + row.height, { class: 'fit-plate' });
  canvas.style.aspectRatio = ratios.sheet;
  box.style.inset = ratios.top + '% auto auto ' + ratios.left + '%';
  box.style.width = ratios.workWidth + '%';
  box.style.height = ratios.workHeight + '%';
  shown.style.width = 100 * row.width / paper.innerW + '%';
  shown.style.height = 100 * row.height / paper.innerH + '%';
  if (row.width > paper.innerW || row.height > paper.innerH) shown.classList.add('blocked');
  box.append(shown);
  canvas.append(box);
  return canvas;
}

function editionLabel(item) {
  if (item.edition?.kind === 'borrow') return { kind: 'borrow', text: '借用版《' + item.edition.title + '》' };
  if (item.edition?.kind === 'clash') return { kind: 'clash', text: '两份借用重叠' };
  return { kind: 'permanent', text: '常设版' };
}

export function showPrintBatch(dialog, context) {
  const points = new Map(context.project.points.map(point => [point.id, point]));
  const filters = flex();
  const pages = tag('div');
  const preview = tag('div', null, { class: 'batch-preview' });
  const summary = tag('div');
  const print = tag('form');
  const status = tag('p', null, { role: 'status' });
  const selections = [];
  const paper = menu(['a4', 'a3', 'a2', 'a1', 'a0'].map(key => [key, key.toUpperCase()]), 'a2');
  const orientation = menu([['portrait', '竖向'], ['landscape', '横向']], 'landscape');
  const padding = textInput(10, 'number', { min: 4, max: 45, step: '1', required: true });
  const moment = textInput('', 'datetime-local', { step: '60', 'aria-label': '出片具体时刻' });
  const find = textInput('', 'search', { placeholder: '按牌号或安装点搜索' });
  const run = tag('button', '检查出片', { type: 'submit', class: 'primary' });
  const save = button('下载出片文件', write);
  let model;
  let sequence = 0;
  filters.append(label('用纸', paper), label('方向', orientation), label('每边留白 mm', padding),
    label('出片时刻（留空 = 常设版）', moment), run, save);
  print.append(filters);
  pane(dialog, '车间出片单', '按当前现场版的牌面实际尺寸和原有版面检查准备单面放样。每张纸印一面。');
  dialog.append(status, label('查找标牌', find), pages, print, summary, preview);
  function discard() {
    sequence++;
    model = null;
    save.disabled = true;
    summary.replaceChildren();
    preview.replaceChildren();
  }

  for (const sign of context.project.signs) {
    for (const side of ['A', 'B']) {
      const choose = textInput('yes', 'checkbox', { 'aria-label': '选入 ' + sign.id + ' ' + side + ' 面' });
      const copies = textInput(1, 'number', { min: 1, max: 3, step: 1,
        'aria-label': sign.id + '/' + side + ' 印数', disabled: true });
      choose.addEventListener('change', () => {
        copies.disabled = !choose.checked;
        discard();
      });
      copies.addEventListener('input', discard);
      selections.push({ sign, side, choose, copies, name: optionLabel(sign, points) });
    }
  }

  function list() {
    const query = find.value.trim().toLocaleLowerCase();
    const checked = selections.filter(row => row.name.toLocaleLowerCase().includes(query));
    pages.replaceChildren(checked.length ? table(['牌号与安装点', '面别', '选入', '印数'], checked.map(item => [
      item.name, item.side, item.choose, item.copies,
    ])) : empty('没有符合搜索的标牌。'));
  }

  function result(value) {
    summary.replaceChildren(flex(statement('纸张尺寸 mm', value.sheet.width + ' × ' + value.sheet.height),
      statement('可出的页数', value.pages), statement('待处理的面', value.blocked), statement('有效出片 m²', display(value.area, 3)),
      statement('出片时刻', value.moment ?? '常设版')),
    table(['牌号', '版本', '印数', '纸页', '检查结论'], value.plates.map(item => {
      const edition = editionLabel(item);
      const editionCell = tag('span', edition.text, { class: 'edition-badge ' + edition.kind });
      const messages = [...item.warnings, ...(item.notes ?? [])];
      return [
        button(item.id + '/' + item.side, () => {
          const base = tag('figure');
          const caption = tag('figcaption', item.id + ' · ' + item.station + ' · ' + item.width + ' × ' + item.height + ' mm');
          caption.append(' ', tag('span', edition.text, { class: 'edition-badge ' + edition.kind }));
          base.prepend(caption);
          renderSvg(base, item.svg);
          base.append(pageFit(value, item));
          base.append(tag('p', messages.join('；') || '放样比例 100%。'));
          preview.replaceChildren(base);
        }),
        editionCell,
        item.copies,
        item.firstPage ? item.firstPage + ' – ' + item.lastPage : '—',
        messages.join('；') || '可以出片',
      ];
    })));
  }

  async function write() {
    if (!model || save.disabled) return;
    const ticket = sequence;
    try {
      const file = await api('/api/print-batch/file', 'POST', model, 'blob');
      if (ticket === sequence && status.isConnected && dialog.open) download(file, 'signsplit-print-batch.html');
    } catch (error) {
      if (ticket === sequence) note(status, error.message, true);
    }
  }

  find.addEventListener('input', list);
  print.addEventListener('input', discard);
  print.addEventListener('submit', async event => {
    event.preventDefault();
    const ticket = ++sequence;
    const items = selections.filter(row => row.choose.checked).map(row => ({
      id: row.sign.id, side: row.side, copies: row.copies.valueAsNumber,
    }));
    if (context.dirty) return note(status, '保存当前编辑中的现场版后，再准备出片单。', true);
    run.disabled = true;
    try {
      const payload = { revision: context.revision, batch: { items, format: paper.value, orientation: orientation.value,
        offset: padding.valueAsNumber, moment: moment.value || null } };
      const report = await api('/api/print-batch', 'POST', payload);
      if (ticket !== sequence || !status.isConnected || !dialog.open) return;
      model = payload;
      result(report);
      note(status, report.blocked ? '先修正未通过的牌面，再生成出片文件。' : '所选牌面已按实际毫米通过检查。', Boolean(report.blocked));
      save.disabled = Boolean(report.blocked);
    } catch (error) {
      if (ticket === sequence && status.isConnected) note(status, error.message, true);
    } finally {
      run.disabled = false;
    }
  });
  discard();
  list();
}
