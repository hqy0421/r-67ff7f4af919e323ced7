import {
  api, button, download, empty, flex, label, localDateTimeValue, menu, note, pane, table, tag, textInput,
} from './workshop.js';

// 星期编号与 Date#getDay 一致：0=周日，6=周六。
const WEEKDAYS = [
  ['0', '周日'], ['1', '周一'], ['2', '周二'], ['3', '周三'], ['4', '周四'],
  ['5', '周五'], ['6', '周六'],
];
const SIDE_OPTIONS = [['A', 'A 面'], ['B', 'B 面']];
const ARROW_KEYS = ['left', 'straight', 'right', 'back'];
const ARROW_OPTIONS = [
  ['left', '← 左行'], ['straight', '↑ 直行'], ['right', '→ 右行'], ['back', '↓ 回程'],
];
const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/u;
const WEEK_MINUTES = 7 * 24 * 60;

function clone(value) {
  return structuredClone(value);
}

function newBorrowId() {
  return 'borrow-' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
}

function newRowId() {
  return 'brow-' + crypto.randomUUID().replace(/-/g, '').slice(0, 8);
}

function pointName(context, id) {
  return context.project.points.find(point => point.id === id)?.zh ?? id;
}

function signById(context, id) {
  return context.project.signs.find(sign => sign.id === id);
}

function neighborIds(context, sign) {
  return context.project.edges
    .filter(edge => edge.includes(sign.point))
    .map(edge => edge.find(id => id !== sign.point));
}

function clockMinutes(value) {
  if (!CLOCK_PATTERN.test(value)) return null;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

// 新建草稿默认复制目标牌面当前面的常设版，保证来路/出口/行结构合法，再改印字与时段。
function blankDraft(context, preset) {
  const presetSign = preset?.signId && signById(context, preset.signId) ? preset.signId : null;
  const signId = presetSign ?? (context.sign && signById(context, context.sign) ? context.sign : context.project.signs[0].id);
  const side = ['A', 'B'].includes(preset?.side) ? preset.side
    : (['A', 'B'].includes(context.side) ? context.side : 'A');
  const sign = signById(context, signId);
  return {
    id: newBorrowId(),
    title: '',
    note: '',
    signId,
    side,
    startWeekday: 6,
    startTime: '09:00',
    endWeekday: 1,
    endTime: '00:00',
    plate: clone(sign.faces[side]),
  };
}

// 与 venue/model.js + venue/schedule.js 的服务端规则保持一致的客户端预检。
function validateDraft(draft, context) {
  if (!draft.title.trim()) return '请填写借用安排名称。';
  if (draft.title.trim().length > 40) return '借用安排名称最多 40 字。';
  if (typeof draft.note === 'string' && draft.note.length > 140) return '备注最多 140 字。';
  const sign = signById(context, draft.signId);
  if (!sign || !['A', 'B'].includes(draft.side)) return '请选择有效的牌号与 A/B 面。';
  if (!Number.isInteger(draft.startWeekday) || draft.startWeekday < 0 || draft.startWeekday > 6 ||
      !Number.isInteger(draft.endWeekday) || draft.endWeekday < 0 || draft.endWeekday > 6) {
    return '请选择开始与交还的星期（周日至周六）。';
  }
  const startMinute = clockMinutes(draft.startTime);
  const endMinute = clockMinutes(draft.endTime);
  if (startMinute === null || endMinute === null) return '开始与交还时间需为 HH:MM（00:00–23:59）。';
  let span = draft.endWeekday * 1440 + endMinute - (draft.startWeekday * 1440 + startMinute);
  if (span <= 0) span += WEEK_MINUTES;
  if (span <= 0 || span >= WEEK_MINUTES) return '借用时段需为短于一周的正时长，请核对开始与交还时间。';
  const neighbors = new Set(neighborIds(context, sign));
  const plate = draft.plate;
  if (!Array.isArray(plate.approaches) || plate.approaches.length === 0 ||
      !plate.approaches.every(id => neighbors.has(id)) ||
      new Set(plate.approaches).size !== plate.approaches.length) {
    return '借用版的读牌来路必须至少选择一个该安装点的邻接通道，且不能重复。';
  }
  const exits = plate.exits ?? {};
  const exitEntries = Object.entries(exits);
  if (!exitEntries.length || !exitEntries.every(([arrow, to]) =>
    ARROW_KEYS.includes(arrow) && neighbors.has(to))) {
    return '借用版的每个箭头出口都必须指向该安装点的相邻通道（或先删除不用的箭头）。';
  }
  if (!Array.isArray(plate.rows) || plate.rows.length > 16) return '借用版指示行最多 16 行。';
  const rowIds = new Set();
  for (const row of plate.rows) {
    if (typeof row.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/iu.test(row.id) || rowIds.has(row.id)) {
      return '借用版指示行编号无效或重复。';
    }
    rowIds.add(row.id);
    if (!context.project.points.some(point => point.id === row.to)) return '存在指向不存在房间的指示行。';
    if (!Object.hasOwn(exits, row.arrow)) return '有指示行使用了尚未配置出口的箭头。';
    if (!Number.isInteger(row.distance) || row.distance < 0 || row.distance > 9999) {
      return '标示距离需为 0 至 9999 的整数米。';
    }
    if (typeof row.copyZh !== 'string' || row.copyZh.length > 96 ||
        typeof row.copyEn !== 'string' || row.copyEn.length > 96) {
      return '借用版中文/英文印字每种最多 96 字符。';
    }
  }
  return null;
}

function badge(text, kind) {
  return tag('span', text, { class: 'edition-badge ' + kind });
}

export function showBorrows(dialog, context) {
  pane(dialog, '每周借用排期 · 借用装牌单',
    '为一个牌面登记每周重复的借用时段：开始时刻启用借用版，交还时刻自动恢复常设版。同一面两份安排在同一时刻有效时，会在核对结果、重演、出片与装牌单中并列指出。');

  const status = tag('p', null, { role: 'status' });
  const momentField = textInput(context.preset?.moment || localDateTimeValue(), 'datetime-local',
    { step: '60', 'aria-label': '借用排期核对时刻' });
  const refreshBtn = button('刷新核对', () => void refreshReport());
  const sheetBtn = button('下载借用装牌单', () => void downloadSheet(), 'primary');
  const controls = flex(label('核对时刻（决定具体安装/取下日期）', momentField), refreshBtn, sheetBtn);

  const reportHost = tag('div', { class: 'borrow-report' });
  const newBtn = button('＋ 登记新的借用时段', () => openEditor(null));
  const newRow = flex(newBtn);
  const editorHost = tag('div', { class: 'borrow-editor-host' });

  dialog.append(status, controls, reportHost, newRow, editorHost);

  let report = null;
  let editingId = null;

  function momentPayload() {
    return momentField.value ? momentField.value : null;
  }

  async function refreshReport() {
    try {
      report = await api('/api/borrows', 'POST', { project: context.project, moment: momentPayload() });
      renderReport();
    } catch (error) {
      note(status, error.message, true);
    }
  }

  async function downloadSheet() {
    try {
      const blob = await api('/api/borrows/sheet', 'POST',
        { project: context.project, moment: momentPayload() }, 'blob');
      download(blob, 'signsplit-borrow-sheet.html');
      note(status, '装牌单已下载：含时段总表、本次启用/取下的具体日期时刻、借用版印图与签认栏。');
    } catch (error) {
      note(status, error.message, true);
    }
  }

  function renderReport() {
    reportHost.replaceChildren();
    if (!report) return;

    const summary = tag('section', null, { class: 'workshop-card borrow-summary' });
    summary.append(tag('h3', '排期核对'));
    summary.append(tag('p',
      (report.moment ? '选定核对时刻：' + report.moment + '，重演与出片均按该时刻裁决有效版。'
        : '未选核对时刻：具体安装/取下日期按当前所在周计算。') +
      ' 共登记 ' + report.arrangements.length + ' 条每周借用安排；' +
      report.overlaps.length + ' 组同面时段重叠；' +
      report.clashes.length + ' 组在选定时刻同时有效。'));
    if (context.dirty) {
      summary.append(tag('p', '当前排期与牌面改动还在工作稿中；下载的装牌单与核对使用当前工作稿，记得在主页面“保存现场版”。',
        { class: 'borrow-dirty-hint' }));
    }
    reportHost.append(summary);

    for (const group of report.clashes) {
      const box = tag('section', null, { class: 'borrow-alert clash' });
      box.append(tag('h3', '该时刻两份安排同时有效 · ' + group.key));
      const list = tag('ul', { class: 'clash-arrangements' });
      for (const item of group.arrangements) {
        list.append(tag('li', '《' + item.title + '》——' + item.windowText));
      }
      box.append(list);
      box.append(tag('p', '重演会在此站点停止并并列两份安排；出片会把该面标为未通过，须先与活动方确认以哪一版为准。'));
      box.append(button('编辑第一份安排', () => openEditor(group.arrangements[0].id)));
      reportHost.append(box);
    }

    for (const pair of report.overlaps) {
      const box = tag('section', null, { class: 'borrow-alert overlap' });
      box.append(tag('h3', '每周时段重叠 · ' + pair.key));
      box.append(tag('p', '《' + pair.first.title + '》与《' + pair.second.title +
        '》在 ' + pair.overlapText + ' 同时有效。重叠允许登记，但同一时刻重演/出片/装牌单都会并列指出这两份安排。'));
      reportHost.append(box);
    }

    if (!report.arrangements.length) {
      reportHost.append(empty('还没有借用安排。点下方“登记新的借用时段”，可直接采用周末活动模式：每周周六 09:00 启用、每周周一 00:00（周日深夜过零点）交还。'));
      return;
    }

    const rows = report.arrangements.map(item => {
      const stateCell = item.active
        ? badge('该时刻有效 · 借用版', 'borrow')
        : tag('span', momentPayload() ? '该时刻为常设版' : '未选时刻', { class: 'borrow-state' });
      const when = tag('div', { class: 'borrow-when' });
      when.append(tag('span', '启用 ' + (item.installAt ?? '—')),
        tag('span', '取下 ' + (item.removeAt ?? '—'), { class: 'remove-at' }));
      const actions = tag('div', { class: 'borrow-actions' });
      actions.append(
        button('编辑', () => openEditor(item.id)),
        button('带去重演', () => takeToReplay(item), 'primary'),
        button('删除', () => removeEntry(item))
      );
      return [
        item.signId + ' / ' + item.side,
        item.station,
        '《' + item.title + '》' + (item.note ? '：' + item.note : ''),
        item.windowText,
        stateCell,
        when,
        actions,
      ];
    });
    reportHost.append(table(
      ['牌号/面', '安装点', '借用安排', '每周时段规则', '核对时刻', '本次启用 / 取下', '操作'],
      rows
    ));
  }

  function removeEntry(item) {
    if (!window.confirm('删除借用安排《' + item.title + '》？删除后该牌面将按常设版裁决。')) return;
    const list = context.project.borrows ?? [];
    const index = list.findIndex(entry => entry.id === item.id);
    if (index >= 0) list.splice(index, 1);
    context.markEdited?.();
    if (editingId === item.id) {
      editingId = null;
      editorHost.replaceChildren();
    }
    note(status, '已删除借用安排《' + item.title + '》。');
    void refreshReport();
  }

  function takeToReplay(item) {
    const value = momentField.value || localDateTimeValue();
    context.useMoment?.(value);
    dialog.close();
  }

  function openEditor(id, preset = null) {
    const existing = id ? (context.project.borrows ?? []).find(entry => entry.id === id) : null;
    editingId = existing ? existing.id : null;
    const draft = existing ? clone(existing) : blankDraft(context, preset);
    const editorStatus = tag('p', null, { role: 'status', class: 'borrow-editor-status' });
    editorHost.replaceChildren();

    const cardNode = tag('section', null, { class: 'workshop-card borrow-editor' });
    cardNode.append(tag('h3', existing ? '编辑借用安排：《' + existing.title + '》' : '登记新的每周借用时段'));

    const titleField = textInput(draft.title, 'text', { maxlength: '40', placeholder: '例如：周末文创市集' });
    const noteField = tag('textarea', null, { rows: '2', maxlength: '140', placeholder: '备注（可选，最多 140 字）' });
    noteField.value = draft.note ?? '';
    const signSelect = menu(context.project.signs.map(sign =>
      [sign.id, sign.id + ' · ' + pointName(context, sign.point)]), draft.signId);
    const sideSelect = menu(SIDE_OPTIONS, draft.side);
    const startWeekday = menu(WEEKDAYS, String(draft.startWeekday));
    const endWeekday = menu(WEEKDAYS, String(draft.endWeekday));
    const startTime = textInput(draft.startTime, 'time', { required: 'true' });
    const endTime = textInput(draft.endTime, 'time', { required: 'true' });

    titleField.addEventListener('input', () => { draft.title = titleField.value; });
    noteField.addEventListener('input', () => { draft.note = noteField.value; });
    startTime.addEventListener('input', () => { draft.startTime = startTime.value; });
    endTime.addEventListener('input', () => { draft.endTime = endTime.value; });
    startWeekday.addEventListener('change', () => { draft.startWeekday = Number(startWeekday.value); });
    endWeekday.addEventListener('change', () => { draft.endWeekday = Number(endWeekday.value); });

    const timeGrid = tag('div', { class: 'borrow-grid' });
    timeGrid.append(
      label('安排名称（最多 40 字）', titleField),
      label('备注（可选）', noteField),
      label('牌号', signSelect),
      label('牌面', sideSelect),
      label('开始星期', startWeekday),
      label('开始时间', startTime),
      label('交还星期', endWeekday),
      label('交还时间', endTime),
    );
    cardNode.append(timeGrid);
    cardNode.append(tag('p', '跨零点/跨周自动顺延：交还相位不晚于开始相位时按一周窗口处理。典型周末活动：开始 周六 09:00，交还 周一 00:00（即星期日深夜过零点，整点起恢复常设版）。',
      { class: 'borrow-hint' }));

    const plateBox = tag('fieldset', null, { class: 'borrow-plate' });
    plateBox.append(tag('legend', '借用版印面（时段开始时换上、结束时取下的版本）'));
    const approachesHost = tag('div', { class: 'borrow-checks' });
    const exitsHost = tag('div', { class: 'borrow-exit-grid' });
    const rowsHost = tag('div', { class: 'borrow-rows' });
    plateBox.append(
      tag('div', '读牌来路（至少勾选一个，须为该安装点的邻接通道）', { class: 'borrow-subhead' }),
      approachesHost,
      tag('div', '箭头出口（每行所用箭头必须在此配置）', { class: 'borrow-subhead' }),
      exitsHost,
      rowsHost,
    );
    const plateActions = flex(
      button('从所选牌面的常设版复制', () => {
        draft.plate = clone(signById(context, draft.signId).faces[draft.side]);
        renderPlate();
        note(editorStatus, '已复制 ' + draft.signId + '/' + draft.side + ' 常设版印面，请按借用活动修改印字。');
      }),
      button('添加指示行', () => {
        if (draft.plate.rows.length >= 16) { note(editorStatus, '借用版最多 16 行。', true); return; }
        const firstArrow = Object.keys(draft.plate.exits)[0];
        if (!firstArrow) { note(editorStatus, '请先配置至少一个箭头出口。', true); return; }
        draft.plate.rows.push({
          id: newRowId(), to: context.project.points[0].id, arrow: firstArrow,
          distance: 0, copyZh: '', copyEn: '',
        });
        renderRows();
      })
    );
    plateBox.append(plateActions);
    cardNode.append(plateBox);

    const form = tag('form', null, { class: 'borrow-form' });
    form.addEventListener('submit', event => event.preventDefault());
    form.append(editorStatus);
    const formActions = flex(
      button('保存到工作稿', event => {
        event.preventDefault();
        const error = validateDraft(draft, context);
        if (error) { note(editorStatus, error, true); return; }
        const borrows = context.project.borrows ?? (context.project.borrows = []);
        const index = borrows.findIndex(entry => entry.id === draft.id);
        if (index >= 0) borrows[index] = draft;
        else borrows.push(draft);
        context.markEdited?.();
        editingId = null;
        editorHost.replaceChildren();
        note(status, '《' + draft.title.trim() + '》已保存到当前工作稿；请在主页面点击“保存现场版”写入服务器。');
        void refreshReport();
      }, 'primary'),
      button('取消编辑', () => {
        editingId = null;
        editorHost.replaceChildren();
      })
    );
    form.append(formActions);
    cardNode.append(form);
    editorHost.append(cardNode);

    function renderApproaches() {
      approachesHost.replaceChildren();
      const sign = signById(context, draft.signId);
      for (const neighbor of neighborIds(context, sign)) {
        const checkbox = tag('input', null, { type: 'checkbox', 'aria-label': '来路 ' + pointName(context, neighbor) });
        checkbox.checked = draft.plate.approaches.includes(neighbor);
        checkbox.addEventListener('change', () => {
          const values = new Set(draft.plate.approaches);
          if (checkbox.checked) values.add(neighbor);
          else values.delete(neighbor);
          draft.plate.approaches = [...values];
        });
        const wrap = tag('label', null, { class: 'borrow-check' });
        wrap.append(checkbox, document.createTextNode(pointName(context, neighbor)));
        approachesHost.append(wrap);
      }
    }

    function renderExits() {
      exitsHost.replaceChildren();
      const sign = signById(context, draft.signId);
      const neighbors = neighborIds(context, sign);
      for (const arrow of ARROW_KEYS) {
        const options = [['', '不使用'], ...neighbors.map(id => [id, pointName(context, id)])];
        const select = menu(options, draft.plate.exits[arrow] ?? '');
        select.setAttribute('aria-label', arrow + ' 箭头出口');
        select.addEventListener('change', () => {
          if (select.value) draft.plate.exits[arrow] = select.value;
          else delete draft.plate.exits[arrow];
          renderRows();
        });
        exitsHost.append(label(ARROW_OPTIONS.find(([key]) => key === arrow)[1] + ' 出口', select));
      }
    }

    function renderRows() {
      rowsHost.replaceChildren();
      draft.plate.rows.forEach((row, index) => {
        const item = tag('li', null, { class: 'borrow-row' });
        const head = tag('div', null, { class: 'borrow-row-head' });
        head.append(tag('span', '指示行 ' + (index + 1) + '（编号 ' + row.id + '）'));
        const remove = button('移除该行', () => {
          draft.plate.rows.splice(index, 1);
          renderRows();
        });
        remove.setAttribute('aria-label', '移除借用版第 ' + (index + 1) + ' 行');
        head.append(remove);

        const toSelect = menu(context.project.points.map(point => [point.id, point.zh + ' / ' + point.en]), row.to);
        toSelect.addEventListener('change', () => { row.to = toSelect.value; });
        const arrowOptions = ARROW_OPTIONS.filter(([key]) => Object.hasOwn(draft.plate.exits, key));
        if (!arrowOptions.some(([key]) => key === row.arrow)) {
          arrowOptions.unshift([row.arrow, (ARROW_OPTIONS.find(([key]) => key === row.arrow)?.[1] ?? row.arrow) + '（未配置出口）']);
        }
        const arrowSelect = menu(arrowOptions, row.arrow);
        arrowSelect.addEventListener('change', () => { row.arrow = arrowSelect.value; });
        const distance = textInput(row.distance, 'number', { min: '0', max: '9999', step: '1', 'aria-label': '距离米' });
        distance.addEventListener('input', () => {
          row.distance = Number.isFinite(distance.valueAsNumber) ? distance.valueAsNumber : 0;
        });
        const zh = textInput(row.copyZh, 'text', { maxlength: '96', placeholder: '中文印字（留空用目标房间名）' });
        zh.addEventListener('input', () => { row.copyZh = zh.value; });
        const en = textInput(row.copyEn, 'text', { maxlength: '96', placeholder: 'English copy (falls back to room name)' });
        en.addEventListener('input', () => { row.copyEn = en.value; });

        const grid = tag('div', null, { class: 'borrow-row-grid' });
        grid.append(
          label('目标房间', toSelect),
          label('箭头', arrowSelect),
          label('标示距离 (m)', distance),
          label('中文印字', zh),
          label('English copy', en),
        );
        item.append(head, grid);
        rowsHost.append(item);
      });
    }

    function renderPlate() {
      renderApproaches();
      renderExits();
      renderRows();
    }

    // 切换牌号/面别：邻接通道与出口集合变化，借用版按该面常设版重建，避免悬空引用。
    const retarget = () => {
      draft.signId = signSelect.value;
      draft.side = sideSelect.value;
      draft.plate = clone(signById(context, draft.signId).faces[draft.side]);
      renderPlate();
      note(editorStatus, '已切换到 ' + draft.signId + '/' + draft.side + '，借用版印面按该面常设版重建。');
    };
    signSelect.addEventListener('change', retarget);
    sideSelect.addEventListener('change', retarget);

    renderPlate();
  }

  void refreshReport();
}
