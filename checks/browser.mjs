import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../web/server.js';

async function until(predicate, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await predicate()) return;
    await delay(70);
  }
  throw new Error('Timed out: ' + description);
}

async function connect(child) {
  let info = '';
  let failure;
  child.stderr.on('data', chunk => { info += chunk; });
  child.once('error', error => { failure = error; });
  await until(() => {
    if (failure) throw failure;
    return info.includes('DevTools listening on ws://127.0.0.1:');
  }, 'local browser started');
  const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(info)[1];
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const socket = new WebSocket(tabs.find(item => item.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const result = JSON.parse(event.data);
    if (pending.has(result.id)) pending.get(result.id)(result);
  });
  async function send(method, params = {}) {
    const id = ++sequence;
    let timer;
    const reply = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Browser request timed out: ' + method)), 8_000);
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    }).finally(() => {
      clearTimeout(timer);
      pending.delete(id);
    });
    if (reply.error) throw new Error(reply.error.message);
    return reply.result;
  }
  return {
    close: () => socket.close(), send,
    async evaluate(action) {
      const outcome = await send('Runtime.evaluate', {
        expression: '(' + action.toString() + ')()', returnByValue: true, awaitPromise: true,
      });
      if (outcome.exceptionDetails) throw new Error(outcome.exceptionDetails.exception?.description ?? outcome.exceptionDetails.text);
      return outcome.result.value;
    },
  };
}

const directory = await mkdtemp(join(tmpdir(), 'signsplit-browser-'));
const server = await createApp({ file: join(directory, 'floor.json') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = spawn(process.env.CHROMIUM_BIN ?? 'chromium', [
  '--headless', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
  '--window-size=1360,1024', '--user-data-dir=' + join(directory, 'profile'), 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
const finished = new Promise(resolve => browser.once('close', resolve));
let page;
try {
  page = await connect(browser);
  const evaluate = page.evaluate;
  await page.send('Page.navigate', { url: origin });
  await until(() => evaluate(() => document.querySelector('#proofs svg')), 'current proofs ready');
  await evaluate(() => {
    window.desk = document.querySelector('#workshop');
    window.tool = what => document.querySelector('[data-tool="' + what + '"]').click();
    window.pressDesk = value => [...desk.querySelectorAll('button')].find(item => item.textContent === value).click();
    window.setDesk = (title, value) => {
      const control = [...desk.querySelectorAll('label')].find(item => item.firstChild.nodeValue === title)
        .querySelector('select,input');
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    tool('patrol');
    setDesk('选择巡检点', 'studio');
    pressDesk('添加停靠');
    pressDesk('计算巡检路线');
  });
  await until(() => evaluate(() => desk.querySelector('svg[aria-label^=巡检]')), 'staff tour drawn');
  assert.match(await evaluate(() => desk.textContent), /外广场 → 主门厅 → 中央廊口 → 回廊转角 → 陶艺教室/u);
  assert.ok(await evaluate(() => [...desk.querySelectorAll('button')].some(btn => btn.textContent === '下载当班巡检单')));
  await evaluate(() => {
    desk.close();
    tool('batch');
    desk.querySelector('[aria-label="选入 F-01 A 面"]').click();
    pressDesk('检查出片');
  });
  await until(() => evaluate(() => desk.textContent.includes('所选牌面已按实际毫米通过检查')), 'validated print batch');
  await evaluate(() => pressDesk('F-01/A'));
  assert.ok(await evaluate(() => desk.querySelector('.page-fit') && desk.querySelector('.batch-preview svg[width="330mm"]')));
  await evaluate(() => {
    desk.close();
    tool('tickets');
    setDesk('工单名称', '剧场导向复核');
    setDesk('经手人', '夜班巡检');
    desk.querySelector('[aria-label="复核 A-03/B"]').click();
    pressDesk('开复核工单');
  });
  await until(() => evaluate(() => desk.querySelector('.ticket-result')), 'persisted ticket opened');
  await evaluate(() => {
    desk.querySelector('[aria-label="A-03/B 核对结果"]').value = '需返工';
    desk.querySelector('[aria-label="A-03/B 核对记录"]').value = '安装点的字面需重看';
    pressDesk('登记');
  });
  await until(() => evaluate(() => desk.textContent.includes('已登记 A-03/B')), 'actual ticket item updated');
  await evaluate(() => {
    desk.close();
    tool('fixture');
    desk.querySelector('[aria-label="备料 F-01"]').click();
    pressDesk('估算备件');
  });
  await until(() => evaluate(() => desk.textContent.includes('已计算 1 个安装点')), 'fixture source dimensions used');
  await evaluate(() => {
    desk.close();
    tool('tags');
    setDesk('首页先跳过格数', 2);
    pressDesk('排版标签');
  });
  await until(() => evaluate(() => desk.querySelector('.batch-preview svg [data-slot="3"]')), 'printed label alignment');
  await evaluate(() => {
    desk.close();
    tool('plate-review');
  });
  await until(() => evaluate(() => desk.textContent.includes('已重算 7 块牌')), 'venue overview');
  await evaluate(() => pressDesk('A-03'));
  assert.match(await evaluate(() => desk.textContent), /回廊转角/u);
  await page.send('Page.reload');
  await until(() => evaluate(() => document.querySelector('#proofs svg')), 'workspace reloaded');
  await evaluate(() => { document.querySelector('[data-tool=tickets]').click(); });
  await until(() => evaluate(() => document.querySelector('#workshop').textContent.includes('剧场导向复核')), 'ticket reopened from disk');
  console.log('PASS: original venue, staff route, physical print preview, saved and reopened ticket, fixture material, selected labels, plate diagnostics');
} finally {
  page?.close();
  browser.kill();
  await finished;
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
