import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStore, inspect, printVersion, RevisionConflict } from '../projects/workspace.js';
import { InvalidProject, validateProject } from '../venue/model.js';
import { createTickets, TicketConflict, TicketMissing } from '../projects/tickets.js';
import { workshopHandler } from './workshop.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/workshop.js', ['workshop.js', 'text/javascript']],
  ['/patrol.js', ['patrol.js', 'text/javascript']],
  ['/print-batch.js', ['print-batch.js', 'text/javascript']],
  ['/tickets.js', ['tickets.js', 'text/javascript']],
  ['/plate-review.js', ['plate-review.js', 'text/javascript']],
  ['/borrows.js', ['borrows.js', 'text/javascript']],
  ['/fixtures.js', ['fixtures.js', 'text/javascript']],
  ['/location-tags.js', ['location-tags.js', 'text/javascript']],
  ['/workshop.css', ['workshop.css', 'text/css']],
  ['/style.css', ['style.css', 'text/css']]
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(response, status, type, body, headers = {}) {
  response.writeHead(status, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store', ...headers });
  response.end(body);
}

function json(response, status, body) {
  send(response, status, 'application/json', JSON.stringify(body));
}

async function requestBody(request) {
  let size = 0;
  const chunks = [];
  for await (const bytes of request) {
    size += bytes.length;
    if (size <= 2_000_000) chunks.push(bytes);
  }
  if (size > 2_000_000) throw new RequestError(413, '工作稿超过 2 MB');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, '工作稿不是有效 JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, '缺少工作稿');
  return body;
}

export async function createApp({ file }) {
  const seedFile = new URL('../venue/cloud-gallery.json', import.meta.url);
  const seed = validateProject(JSON.parse(await readFile(seedFile, 'utf8')));
  const store = createStore({ file, seed });
  const workshop = workshopHandler({ store, tickets: createTickets(file + '.tickets'), json, send, requestBody });

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://signsplit.local');
      const method = request.method;
      const pathname = url.pathname;
      const asset = assets.get(pathname);
      if (method === 'GET' && asset) {
        const [name, contentType] = asset;
        return send(response, 200, contentType, await readFile(new URL('../public/' + name, import.meta.url)));
      }
      if (method === 'GET' && pathname === '/api/project') {
        return json(response, 200, await store.open());
      }
      if (method === 'PUT' && pathname === '/api/project') {
        const { revision, project } = await requestBody(request);
        if (!Number.isSafeInteger(revision) || revision < 0) throw new RequestError(400, '需要现场版版本号');
        return json(response, 200, await store.save(project, revision));
      }
      if (method === 'POST' && pathname === '/api/inspect') {
        const { project, start, moment, time, when } = await requestBody(request);
        const result = inspect(project, start, moment ?? time ?? when ?? null);
        if (start && !result.trace) throw new RequestError(422, '请选择有效的来路及目标房间');
        return json(response, 200, result);
      }
      if (method === 'GET' && pathname === '/proof.html') {
        const snapshot = await store.open();
        const requested = url.searchParams.get('revision');
        if (requested !== null && requested !== String(snapshot.revision)) throw new RevisionConflict(snapshot.revision);
        const moment = url.searchParams.get('moment') ?? url.searchParams.get('time');
        return send(response, 200, 'text/html', printVersion(snapshot, moment), {
          'content-disposition': 'attachment; filename="signsplit-r' + snapshot.revision + '.html"'
        });
      }
      if (await workshop(method, url, request, response)) return;
      return json(response, 404, { error: '找不到该页面' });
    } catch (error) {
      if (error instanceof InvalidProject) return json(response, 422, { error: error.message });
      if (error instanceof RevisionConflict) return json(response, 409, { error: error.message, revision: error.current });
      if (error instanceof RequestError) return json(response, error.status, { error: error.message });
      if (error instanceof TicketMissing) return json(response, 404, { error: error.message });
      if (error instanceof TicketConflict || error.status === 409) return json(response, 409, { error: error.message });
      console.error(error);
      return json(response, 500, { error: '无法读取或写入现场工作区' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = resolve(process.env.SIGNSPLIT_DATA ?? 'var/project.json');
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 4173);
  const server = await createApp({ file });
  server.listen(port, host, () => console.log('SignSplit http://' + host + ':' + server.address().port));
}
