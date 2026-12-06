import { planPatrol, tabulateFindings } from '../audit/patrol.js';
import { patrolSheet } from '../audit/patrol-sheet.js';
import { arrangePlateBatch, batchSheet } from '../proof/batch.js';
import { estimateFixtures, fixturesSheet } from '../proof/fixtures.js';
import { arrangeLocationTags, locationTagPreview, locationTags } from '../proof/location-tags.js';
import { ticketSheet } from '../proof/ticket-sheet.js';
import { borrowReport, borrowSheet } from '../proof/borrows.js';
import { ticketCsv } from '../projects/tickets.js';
import { inspect } from '../projects/workspace.js';
import { InvalidProject, validateProject } from '../venue/model.js';

function version(active, request) {
  if (active.revision !== request) {
    const error = new Error('现场版已更新，请重开后再次操作。');
    error.status = 409;
    throw error;
  }
}

export function workshopHandler({ store, tickets, json, send, requestBody }) {
  return async function workshop(method, url, request, response) {
    const path = url.pathname;
    if (method === 'POST' && path === '/api/patrol') {
      const { project, patrol } = await requestBody(request);
      json(response, 200, planPatrol(validateProject(project), patrol));
      return true;
    }
    if (method === 'POST' && path === '/api/patrol/sheet') {
      const { project, patrol, info } = await requestBody(request);
      send(response, 200, 'text/html', patrolSheet(validateProject(project), patrol, info), {
        'content-disposition': 'attachment; filename="signsplit-patrol-sheet.html"',
      });
      return true;
    }
    if (method === 'POST' && path === '/api/plate-summary') {
      const { project } = await requestBody(request);
      const report = inspect(project);
      json(response, 200, tabulateFindings(project, report.audit, report.proofs));
      return true;
    }
    if (method === 'POST' && ['/api/fixtures', '/api/fixtures/file'].includes(path)) {
      const { project, fixtures } = await requestBody(request);
      const result = estimateFixtures(validateProject(project), fixtures);
      if (path.endsWith('/file')) {
        send(response, 200, 'text/html', fixturesSheet(result), {
          'content-disposition': 'attachment; filename="signsplit-fixtures.html"',
        });
      } else {
        json(response, 200, result);
      }
      return true;
    }
    if (method === 'POST' && ['/api/location-tags', '/api/location-tags/file'].includes(path)) {
      const { project, labels } = await requestBody(request);
      const result = arrangeLocationTags(validateProject(project), labels);
      if (path.endsWith('/file')) {
        send(response, 200, 'text/html', locationTags(result), {
          'content-disposition': 'attachment; filename="signsplit-location-tags.html"',
        });
      } else {
        json(response, 200, { ...result, previews: result.pages.map((_, index) => locationTagPreview(result, index)) });
      }
      return true;
    }
    if (method === 'POST' && ['/api/print-batch', '/api/print-batch/file'].includes(path)) {
      const { revision, batch } = await requestBody(request);
      const active = await store.open();
      version(active, revision);
      const result = arrangePlateBatch(active.project, batch);
      if (path.endsWith('/file')) {
        send(response, 200, 'text/html', batchSheet(result, active.revision), {
          'content-disposition': 'attachment; filename="signsplit-print-batch.html"',
        });
      } else {
        json(response, 200, { ...result, revision: active.revision });
      }
      return true;
    }
    if (method === 'POST' && ['/api/borrows', '/api/borrows/sheet'].includes(path)) {
      const { project, moment } = await requestBody(request);
      validateProject(project);
      if (path.endsWith('/sheet')) {
        send(response, 200, 'text/html', borrowSheet(project, moment), {
          'content-disposition': 'attachment; filename="signsplit-borrow-sheet.html"',
        });
      } else {
        json(response, 200, borrowReport(project, moment));
      }
      return true;
    }
    if (path === '/api/tickets') {
      if (method === 'GET') {
        const { searchParams } = url;
        for (const key of ['text', 'stage']) {
          if (searchParams.getAll(key).length > 1) throw new InvalidProject('检索字段不能重复。');
        }
        const list = await tickets.list({ text: searchParams.get('text'), stage: searchParams.get('stage') });
        json(response, 200, list);
        return true;
      }
      if (method === 'POST') {
        const body = await requestBody(request);
        const current = await store.open();
        json(response, 201, await tickets.add(body, current));
        return true;
      }
    }
    const ticket = /^\/api\/tickets\/([a-f0-9-]{36})(\/sheet|\/print)?$/u.exec(path);
    if (ticket && method === 'GET') {
      const found = await tickets.read(ticket[1]);
      if (ticket[2] === '/sheet') send(response, 200, 'text/csv', ticketCsv(found), {
        'content-disposition': 'attachment; filename="signsplit-review-ticket.csv"',
      });
      else if (ticket[2] === '/print') send(response, 200, 'text/html', ticketSheet(found), {
        'content-disposition': 'attachment; filename="signsplit-review-ticket.html"',
      });
      else json(response, 200, found);
      return true;
    }
    if (ticket && !ticket[2] && method === 'PUT') {
      const body = await requestBody(request);
      json(response, 200, await tickets.revise(ticket[1], body));
      return true;
    }
    return false;
  };
}
