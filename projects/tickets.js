import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InvalidProject } from '../venue/model.js';

const statuses = ['待接单', '已接单', '已复核'];
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const limit = 210;

export class TicketConflict extends Error {}
export class TicketMissing extends Error {}

function name(value, title, maximum, required = false) {
  if (typeof value !== 'string' || value.length > maximum || required && !value.trim() ||
    /[\u0000-\u001f]/u.test(value)) throw new InvalidProject(title + '需为一行且最多 ' + maximum + ' 字。');
  return value.trim();
}

function stamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT/u.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new InvalidProject('复核工单日期无效。');
  }
  return value;
}

function fields(details) {
  if (!details || typeof details !== 'object') throw new InvalidProject('缺少复核工单资料。');
  const stage = details.stage ?? statuses[0];
  if (!statuses.includes(stage)) throw new InvalidProject('未知复核工单状态。');
  return {
    title: name(details.title, '工单名称', 75, true),
    owner: name(details.owner, '接单人', 50, true),
    note: name(details.note ?? '', '备注', 220),
    stage,
  };
}

function requested(job, current) {
  const plates = new Map(current.project.signs.map(sign => [sign.id, sign]));
  if (!Array.isArray(job.items) || !job.items.length || job.items.length > 60) {
    throw new InvalidProject('每张复核工单选择 1–60 个牌面。');
  }
  const picked = new Set();
  return job.items.map(item => {
    if (!item || !plates.has(item.id) || !['A', 'B'].includes(item.side)) {
      throw new InvalidProject('工单包含不存在的牌面。');
    }
    const key = item.id + '/' + item.side;
    if (picked.has(key)) throw new InvalidProject(key + ' 已经加到本单。');
    picked.add(key);
    const sign = plates.get(item.id);
    const point = current.project.points.find(entry => entry.id === sign.point);
    return { id: sign.id, side: item.side, point: point.id, station: point.zh, width: sign.width,
      height: sign.height, result: '待查', finding: '' };
  });
}

function storedItem(item) {
  if (!item || typeof item.id !== 'string' || typeof item.point !== 'string' || !['A', 'B'].includes(item.side) ||
      !['待查', '无问题', '需返工'].includes(item.result) || !Number.isFinite(item.width) || !Number.isFinite(item.height)) {
    throw new InvalidProject('复核工单有损坏的牌面项。');
  }
  const station = name(item.station, '安装点', 96, true);
  const finding = name(item.finding, '核对结果', 140, item.result === '需返工');
  return { id: item.id, side: item.side, point: item.point, station, width: item.width, height: item.height,
    result: item.result, finding };
}

function persisted(raw) {
  if (!raw || !idPattern.test(raw.id) || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
      !Number.isSafeInteger(raw.version) || raw.version < 1 || !Array.isArray(raw.items) || !raw.items.length ||
      raw.items.length > 60) throw new InvalidProject('复核工单格式无效。');
  const items = raw.items.map(storedItem);
  if (new Set(items.map(item => item.id + '/' + item.side)).size !== items.length) {
    throw new InvalidProject('复核工单存了重复的牌面。');
  }
  const info = fields(raw);
  if (info.stage === '已复核' && items.some(item => item.result === '待查')) {
    throw new InvalidProject('仍有待查的牌面。');
  }
  return { ...info, items, id: raw.id, revision: raw.revision, version: raw.version,
    created: stamp(raw.created), updated: stamp(raw.updated) };
}

function updateItem(ticket, edit) {
  if (!edit || !edit.item) return ticket.items;
  const { id, side, result, finding } = edit.item;
  const index = ticket.items.findIndex(row => row.id === id && row.side === side);
  if (index < 0) throw new InvalidProject('要更新的牌面不在本单内。');
  const items = ticket.items.slice();
  items[index] = storedItem({ ...items[index], result, finding });
  return items;
}

function matches(ticket, options) {
  const { text, stage } = options;
  return (!stage || ticket.stage === stage) && (!text ||
    (ticket.title + ' ' + ticket.owner + ' ' + ticket.items.map(row => row.id + ' ' + row.station).join(' '))
      .toLocaleLowerCase().includes(text));
}

export function createTickets(file) {
  let tail = Promise.resolve();
  async function all() {
    let payload;
    try {
      payload = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    if (payload.length > 4_000_000) throw new Error('复核工单数据超出读入上限。');
    const saved = JSON.parse(payload);
    if (saved.schema !== 1 || !Array.isArray(saved.tickets) || saved.tickets.length > limit) {
      throw new Error('复核工单文件不是受支持的格式。');
    }
    return saved.tickets.map(persisted);
  }

  function change(update) {
    const pending = tail.then(async () => {
      const prev = await all();
      const { next, result } = await update(prev);
      const contents = JSON.stringify({ schema: 1, tickets: next }) + '\n';
      if (contents.length > 4_000_000 || next.length > limit) throw new InvalidProject('复核工单已达到存储上限。');
      await mkdir(dirname(file), { recursive: true });
      const stage = file + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(stage, contents, { flag: 'wx' });
        await rename(stage, file);
      } finally {
        await unlink(stage).catch(() => {});
      }
      return result;
    });
    tail = pending.catch(() => {});
    return pending;
  }

  function lookup(tickets, id, version) {
    const ticket = tickets.find(item => item.id === id);
    if (!ticket) throw new TicketMissing('找不到这张复核工单。');
    if (version !== undefined && version !== ticket.version) throw new TicketConflict('工单已更新，请重新打开。');
    return ticket;
  }

  return {
    async list(params) {
      const text = name(params.text ?? '', '检索文字', 75).toLocaleLowerCase();
      const stage = params.stage || '';
      if (stage && !statuses.includes(stage)) throw new InvalidProject('未知工单筛选状态。');
      return (await all()).filter(row => matches(row, { text, stage })).map(row => ({
        id: row.id, title: row.title, owner: row.owner, stage: row.stage, updated: row.updated, revision: row.revision,
        count: row.items.length, checked: row.items.filter(item => item.result !== '待查').length,
      })).sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
    },
    async read(id) {
      return lookup(await all(), id);
    },
    add(details, current) {
      if (!details || details.revision !== current.revision) throw new TicketConflict('现场版已更新，请重开并重新选牌。');
      return change(prev => {
        const time = new Date().toISOString();
        const candidate = persisted({ ...fields(details), stage: '待接单', id: randomUUID(),
          revision: current.revision, version: 1, items: requested(details, current), created: time, updated: time });
        return { next: [candidate, ...prev], result: candidate };
      });
    },
    revise(id, update) {
      return change(prev => {
        const active = lookup(prev, id, update.version ?? -1);
        const data = update.metadata ? fields(update.metadata) : fields(active);
        const candidate = persisted({ ...active, ...data, version: active.version + 1,
          updated: new Date().toISOString(), items: updateItem(active, update) });
        return { next: prev.map(item => item.id === id ? candidate : item), result: candidate };
      });
    },
  };
}

export function ticketCsv(ticket) {
  const rows = [['复核工单', ticket.title], ['对照现场版', 'R' + ticket.revision], ['经手人', ticket.owner],
    ['状态', ticket.stage], ['备注', ticket.note], ['牌号', '面别', '安装位', '宽 mm', '高 mm', '核对结果', '记录']];
  for (const item of ticket.items) rows.push([item.id, item.side, item.station, item.width, item.height, item.result, item.finding]);
  function escaped(value) {
    if (typeof value === 'number') return String(value);
    const safe = /^\s*[=+@-]/u.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  return '\ufeff' + rows.map(line => line.map(escaped).join(',')).join('\r\n') + '\r\n';
}
