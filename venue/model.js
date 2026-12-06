export const SIDES = ['A', 'B'];
export const ARROWS = { left: '←', straight: '↑', right: '→', back: '↓' };

export class InvalidProject extends Error {}

function requireValue(condition, message) {
  if (!condition) throw new InvalidProject(message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value, max) {
  return typeof value === 'string' && value.length <= max && !/[\u0000-\u001f]/u.test(value);
}

function isName(value, max) {
  return isText(value, max) && value.trim().length > 0;
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function collectIds(items, name) {
  const ids = new Set();
  for (const object of items) {
    requireValue(isObject(object) && typeof object.id === 'string' &&
      /^[a-z0-9][a-z0-9-]{0,39}$/i.test(object.id), name + '需要有效编号');
    requireValue(!ids.has(object.id), name + '编号重复：' + object.id);
    ids.add(object.id);
  }
  return ids;
}

export function venueIndex(project) {
  const points = new Map(project.points.map(point => [point.id, point]));
  const adjacent = new Map(project.points.map(point => [point.id, new Set()]));
  for (const [a, b] of project.edges) {
    adjacent.get(a).add(b);
    adjacent.get(b).add(a);
  }
  const mounted = new Map();
  for (const sign of project.signs) {
    const signs = mounted.get(sign.point) ?? [];
    signs.push(sign);
    mounted.set(sign.point, signs);
  }
  return { points, adjacent, mounted };
}

export function rowCopy(row, points) {
  const point = points.get(row.to);
  return { zh: row.copyZh.trim() || point.zh, en: row.copyEn.trim() || point.en };
}

function validateFace(face, neighbors, name, pointIds) {
  requireValue(isObject(face), name + '缺少印面');
  requireValue(Array.isArray(face.approaches) && face.approaches.length > 0 &&
    face.approaches.every(id => neighbors.has(id)) &&
    new Set(face.approaches).size === face.approaches.length, name + '来路必须是不同的邻接通道');
  requireValue(isObject(face.exits) && Object.keys(face.exits).length > 0 &&
    Object.entries(face.exits).every(([arrow, point]) => Object.hasOwn(ARROWS, arrow) &&
      neighbors.has(point)), name + '箭头必须对应邻接出口');
  requireValue(Array.isArray(face.rows) && face.rows.length <= 16, name + '最多容纳 16 行');
  collectIds(face.rows, name + '指示行');
  for (const row of face.rows) {
    requireValue(pointIds.has(row.to), name + '指向不存在的房间');
    requireValue(typeof row.arrow === 'string' && Object.hasOwn(face.exits, row.arrow), name + '包含未配置出口的箭头');
    requireValue(inRange(row.distance, 0, 9999) && Number.isInteger(row.distance), name + '标示距离需为 0 至 9999 的整数米');
    requireValue(isText(row.copyZh, 96) && isText(row.copyEn, 96), name + '印字每种语言最多 96 字符');
  }
}

export function validateProject(project) {
  requireValue(isObject(project) && isName(project.name, 90), '需要项目名称');
  requireValue(Array.isArray(project.points) && project.points.length >= 2 && project.points.length <= 150,
    '场馆需要 2 至 150 个点位');
  requireValue(Array.isArray(project.edges) && project.edges.length <= 360, '通道最多 360 条');
  requireValue(Array.isArray(project.signs) && project.signs.length > 0 && project.signs.length <= 100,
    '项目需要 1 至 100 块标牌');
  const pointIds = collectIds(project.points, '点位');
  collectIds(project.signs, '标牌');
  for (const point of project.points) {
    requireValue(isName(point.zh, 96) && isName(point.en, 96), '点位需要双语名称');
    requireValue(inRange(point.x, 0, 100) && inRange(point.y, 0, 100), '点位坐标超出平面图范围');
  }
  const edges = new Set();
  for (const edge of project.edges) {
    requireValue(Array.isArray(edge) && edge.length === 2 && edge[0] !== edge[1] &&
      edge.every(point => pointIds.has(point)), '通道需要两个不同的有效点位');
    const key = [...edge].sort().join(':');
    requireValue(!edges.has(key), '重复通道：' + key);
    edges.add(key);
  }
  const { adjacent } = venueIndex(project);
  for (const sign of project.signs) {
    requireValue(pointIds.has(sign.point), sign.id + ' 安装点不存在');
    requireValue(inRange(sign.width, 120, 1500) && inRange(sign.height, 48, 900) &&
      inRange(sign.margin, 4, 60) && inRange(sign.gap, 0, 40), sign.id + ' 版面尺寸超出允许范围');
    requireValue(isObject(sign.faces), sign.id + '需要双面');
    const neighbors = adjacent.get(sign.point);
    for (const side of SIDES) validateFace(sign.faces[side], neighbors, sign.id + '/' + side, pointIds);
    requireValue(sign.faces.A.approaches.every(id => !sign.faces.B.approaches.includes(id)),
      sign.id + ' 的同一来路只能看到该牌的一个面');
  }
  validateBorrows(project, adjacent, pointIds);
  return project;
}

const CLOCK_VALUE = /^([01]\d|2[0-3]):([0-5]\d)$/u;
const WEEK_MINUTES_VALUE = 7 * 24 * 60;

function clockMinutes(value) {
  if (typeof value !== 'string' || !CLOCK_VALUE.test(value)) return null;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

// 每周借用安排：周期窗口 + 该面的完整借用版印面。
// 同一面的时段重叠不在此判错（重叠是允许登记的现实情况），由调度层并列指出两份安排。
export function validateBorrows(project, adjacent = venueIndex(project).adjacent, pointIds = collectIds(project.points, '点位')) {
  const borrows = project.borrows ?? [];
  requireValue(Array.isArray(borrows) && borrows.length <= 100, '借用安排最多 100 条');
  collectIds(borrows, '借用安排');
  const signs = new Map(project.signs.map(sign => [sign.id, sign]));
  for (const borrow of borrows) {
    requireValue(isObject(borrow), '借用安排格式无效');
    requireValue(isName(borrow.title, 40), borrow.id + ' 需要借用安排名称（最多 40 字）');
    requireValue(isText(borrow.note ?? '', 140), borrow.id + ' 备注最多 140 字且不能含控制字符');
    const sign = signs.get(borrow.signId);
    requireValue(sign && SIDES.includes(borrow.side), borrow.id + ' 必须登记到有效的标牌与 A/B 面');
    requireValue(Number.isInteger(borrow.startWeekday) && inRange(borrow.startWeekday, 0, 6) &&
      Number.isInteger(borrow.endWeekday) && inRange(borrow.endWeekday, 0, 6),
      borrow.id + ' 的开始与交还星期需在周日至周六之间');
    const startMinute = clockMinutes(borrow.startTime);
    const endMinute = clockMinutes(borrow.endTime);
    requireValue(startMinute !== null && endMinute !== null, borrow.id + ' 的开始与交还时间需为 HH:MM');
    let span = borrow.endWeekday * 1440 + endMinute - (borrow.startWeekday * 1440 + startMinute);
    if (span <= 0) span += WEEK_MINUTES_VALUE; // 跨零点 / 跨周
    requireValue(span > 0 && span < WEEK_MINUTES_VALUE,
      borrow.id + ' 的借用时段需为短于一周的正时长，请核对开始与交还时间');
    requireValue(isObject(borrow.plate), borrow.id + ' 缺少借用版印面');
    validateFace(borrow.plate, adjacent.get(sign.point), '借用安排 ' + borrow.id + ' 的借用版', pointIds);
  }
  return borrows;
}
