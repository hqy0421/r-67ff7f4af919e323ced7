import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { auditGroup, traceRoute } from '../audit/walk.js';
import { printSheet, signProofs } from '../proof/layout.js';
import { validateProject } from '../venue/model.js';
import { scheduleOverview } from '../venue/schedule.js';

export class RevisionConflict extends Error {
  constructor(current) {
    super('服务器已有更新。请重新打开现场版并核对你的修改。');
    this.current = current;
  }
}

export function createStore({ file, seed }) {
  let queue = Promise.resolve();

  async function open() {
    let raw;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { revision: 0, project: structuredClone(seed) };
    }
    const snapshot = JSON.parse(raw);
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1) {
      throw new Error('工作区版本无效');
    }
    validateProject(snapshot.project);
    return snapshot;
  }

  function save(project, expected) {
    const pending = queue.then(async () => {
      validateProject(project);
      const active = await open();
      if (active.revision !== expected) throw new RevisionConflict(active.revision);
      const saved = { revision: active.revision + 1, project };
      await mkdir(dirname(file), { recursive: true });
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temp, JSON.stringify(saved, null, 2) + '\n', { flag: 'wx' });
        await rename(temp, file);
      } finally {
        await unlink(temp).catch(() => {});
      }
      return saved;
    });
    queue = pending.catch(() => {});
    return pending;
  }

  return { open, save };
}

export function inspect(project, start, moment = null) {
  validateProject(project);
  return {
    audit: auditGroup(project, moment),
    proofs: signProofs(project, moment),
    trace: start ? traceRoute(project, start, moment) : null,
    schedule: scheduleOverview(project, moment),
  };
}

export function printVersion({ project, revision }, moment = null) {
  return printSheet(project, revision, signProofs(project, moment), auditGroup(project, moment), moment);
}
