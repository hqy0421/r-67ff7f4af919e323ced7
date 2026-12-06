import { api, button, display, download, empty, flex, label, menu, note, optionLabel, pane, renderSvg,
  setOptions, statement, table, tag, textInput } from './workshop.js';

export function showLocationTags(dialog, context) {
  const project = context.project;
  const locations = new Map(project.points.map(item => [item.id, item]));
  const collection = tag('div');
  const details = tag('div');
  const feedback = tag('p', null, { role: 'status' });
  const drawn = tag('div', null, { class: 'batch-preview' });
  const paper = menu([['a4', 'A4'], ['letter', 'Letter']]);
  const copies = textInput(1, 'number', { min: 1, max: 4, step: 1, required: true });
  const omit = textInput(0, 'number', { min: 0, max: 15, step: 1, required: true });
  const heading = textInput('安装备件', 'text', { maxlength: 36 });
  const search = textInput('', 'search', { placeholder: '按安装点或牌号过滤' });
  const page = menu([]);
  const form = tag('form');
  const run = tag('button', '排版标签', { type: 'submit', class: 'primary' });
  const exportFile = button('下载标签文件', fetchFile);
  let report;
  let sent;
  let sequencing = 0;
  const elements = project.signs.map(row => {
    const item = textInput(row.id, 'checkbox', { 'aria-label': '打印标签 ' + row.id });
    item.checked = true;
    return { row, item, display: optionLabel(row, locations) };
  });
  const whole = button('选全部', () => changeChoices(true));
  const zero = button('清空选择', () => changeChoices(false));
  pane(dialog, '安装备件标签', '用原牌号和安装位置标记备件。可接着使用首页剩下的标签格。');
  form.append(flex(label('纸型', paper), label('每牌份数', copies), label('首页先跳过格数', omit),
    label('标签批次名', heading)), flex(label('查找牌位', search), whole, zero), collection,
  flex(run, label('查看纸页', page), exportFile));
  dialog.append(form, feedback, details, drawn);

  function showChoices() {
    const text = search.value.trim().toLocaleLowerCase();
    const filtered = elements.filter(item => item.display.toLocaleLowerCase().includes(text));
    collection.replaceChildren(filtered.length ? table(['牌号及安装点', '印标签'], filtered.map(item => [
      item.display, item.item,
    ])) : empty('没有符合条件的牌位。'));
  }

  function dirty() {
    if (report) note(feedback, '标签条件已修改，重新排版后可以下载。');
    report = null;
    sent = null;
    sequencing++;
    page.disabled = exportFile.disabled = true;
    drawn.replaceChildren();
    details.replaceChildren();
  }

  function changeChoices(on) {
    for (const element of elements) element.item.checked = on;
    dirty();
  }

  function paint() {
    if (!report) return;
    const index = Number(page.value);
    const host = tag('figure');
    renderSvg(host, report.previews[index]);
    host.prepend(tag('figcaption', '纸张 ' + display(report.paper.width) + ' × ' + display(report.paper.height) + ' mm'));
    const list = table(['格号', '牌号', '安装点', '第几份'], report.pages[index].map(row => [
      row.number, row.id, row.zh, row.copy,
    ]));
    drawn.replaceChildren(host, list);
  }

  async function fetchFile() {
    if (!sent) return;
    const marker = sequencing;
    try {
      const file = await api('/api/location-tags/file', 'POST', sent, 'blob');
      if (marker === sequencing && feedback.isConnected && dialog.open) download(file, 'signsplit-installation-labels.html');
    } catch (error) {
      if (marker === sequencing) note(feedback, error.message, true);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    run.disabled = true;
    const marker = ++sequencing;
    const payload = { project, labels: { paper: paper.value, copies: copies.valueAsNumber, omit: omit.valueAsNumber,
      heading: heading.value, ids: elements.filter(item => item.item.checked).map(item => item.row.id) } };
    try {
      const result = await api('/api/location-tags', 'POST', payload);
      if (marker !== sequencing || !feedback.isConnected || !dialog.open) return;
      report = result;
      sent = payload;
      setOptions(page, report.pages.map((_, index) => [index, '第 ' + (index + 1) + ' 页']), 0);
      details.replaceChildren(flex(statement('每页格数', report.capacity), statement('完整标签', report.count),
        statement('所用纸张', report.pages.length)));
      exportFile.disabled = false;
      paint();
      note(feedback, '按实际尺寸打印标签，第一页保留前 ' + report.omit + ' 个格位。');
    } catch (error) {
      if (marker === sequencing) note(feedback, error.message, true);
    } finally {
      run.disabled = false;
    }
  });
  page.addEventListener('change', paint);
  search.addEventListener('input', showChoices);
  form.addEventListener('input', event => {
    if (event.target !== page && event.target !== search) dirty();
  });
  dirty();
  showChoices();
}
