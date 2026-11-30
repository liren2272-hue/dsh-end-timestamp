// v1.3.4 regression: prove the end-timestamp badge lands ONLY in the unique
// [data-turn-tail=N] container, never in a reasoning/思考记录 flowItem.
// Runs the REAL client factory from two sources: the pre-fix backup (expected
// to FAIL the placement assertion) and the patched client.js (expected PASS).
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..');
const T = new Date('2026-01-01T14:23:45').getTime();
function flush() { return new Promise((r) => setImmediate(r)); }

function makeEl(tag) {
  const el = { tagName: tag, nodeType: 1, children: [], attrs: {}, style: { cssText: '' }, parentNode: null };
  el.setAttribute = (k, v) => { el.attrs[k] = v; };
  el.getAttribute = (k) => (k in el.attrs ? el.attrs[k] : null);
  el.appendChild = (c) => { c.parentNode = el; el.children.push(c); return c; };
  el.insertBefore = (c, ref) => { c.parentNode = el; const i = el.children.indexOf(ref); if (i < 0) el.children.push(c); else el.children.splice(i, 0, c); return c; };
  el.removeChild = (c) => { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = null; return c; };
  el.contains = (n) => el.children.indexOf(n) >= 0;
  el.querySelector = (sel) => {
    const m = /\[data-end-timestamp-(inline|duration)\]/.exec(sel);
    if (m) return findDeep(el, (x) => x.attrs && x.attrs['data-end-timestamp-' + m[1]]);
    const b = /\[data-end-timestamp-badge\]/.exec(sel);
    if (b) return findDeep(el, (x) => x.attrs && x.attrs['data-end-timestamp-badge']);
    return null;
  };
  el.querySelectorAll = () => [];
  Object.defineProperty(el, 'textContent', {
    configurable: true,
    get() { return el.children.map((c) => (c.nodeType === 3 ? c.textContent : c.textContent)).join(''); },
    set(v) { el.children = []; if (v !== '') el.children.push({ nodeType: 3, textContent: String(v), parentNode: el }); },
  });
  return el;
}
function findDeep(node, pred) {
  for (const c of node.children || []) { if (pred(c)) return c; const r = findDeep(c, pred); if (r) return r; }
  return null;
}

// Simulated DOM for one turn: a unique tail container plus three [data-chat-turn]
// flowItems, the LAST of which is the reasoning/思考记录 container. This is the
// exact shape that made the pre-fix `els[els.length-1]` badge land in thinking.
function installDom(turn) {
  const tail = makeEl('div'); tail.setAttribute('data-turn-tail', String(turn));
  const response = makeEl('div'); response.setAttribute('data-chat-turn', String(turn));
  const tools = makeEl('div'); tools.setAttribute('data-chat-turn', String(turn));
  const reasoning = makeEl('div'); reasoning.setAttribute('data-chat-turn', String(turn)); reasoning.setAttribute('data-turn-process-inline', 'true');
  const chatTurns = [response, tools, reasoning];
  globalThis.document = {
    querySelector: (sel) => (sel && sel.indexOf('data-turn-process') >= 0 ? null : null),
    querySelectorAll: (sel) => {
      if (sel.indexOf('data-turn-tail=') >= 0) return [tail];
      if (sel.indexOf('data-chat-turn=') >= 0) return chatTurns;
      if (sel.indexOf('data-row-key^=') >= 0) return [];
      return [];
    },
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t), parentNode: null }),
  };
  return { tail, reasoning };
}

function loadClient(src) {
  const captured = [];
  const fakeWindow = { __ModuleLoader__: { load(spec) { captured.push(spec); } } };
  const require = (id) => {
    if (id === 'react') return { createElement: (t, p, ...c) => ({ t, p, c }), useEffect: (cb) => { cb(); return undefined; } };
    throw new Error('unexpected require ' + id);
  };
  new Function('window', 'require', src)(fakeWindow, require);
  const plugin = captured[0].factory(require);
  let component = null;
  plugin.apply({ slots: { inject(s, fn) { component = fn(); }, register(_o, c) { return c; } } });
  return component;
}
function makeTurn(turn) {
  return { status: 'closed', turn, end: { time: T }, data: { get: () => null, source: () => ({ subscribe: () => () => {} }) } };
}

async function run(label, src, expectFixed) {
  const dom = installDom(90);
  globalThis.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, turns: [{ turn: 90, endTime: T, kind: 'failed', models: ['workbuddy/hy4flash-free'] }] }) });
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  const component = loadClient(src);
  component({ turn: makeTurn(90), sessionId: 'badge-session' });
  await flush(); await flush(); await flush();
  const inTail = dom.tail.children.some((c) => c.attrs && c.attrs['data-end-timestamp-badge']);
  const inReasoning = dom.reasoning.children.some((c) => c.attrs && c.attrs['data-end-timestamp-badge']);
  const badgeText = (() => { const b = findDeep(dom.tail, (x) => x.attrs && x.attrs['data-end-timestamp-badge']); return b ? b.textContent : ''; })();
  const ok = inTail && !inReasoning && badgeText.includes('结束于') && badgeText.includes('hy4flash-free');
  console.log(label + ': badgeInTail=' + inTail + ' badgeInReasoning=' + inReasoning + ' text=' + JSON.stringify(badgeText) + ' -> ' + (ok ? 'PASS' : 'FAIL'));
  return ok === expectFixed;
}

(async () => {
  const orig = fs.readFileSync(path.join(DIR, 'client.js'), 'utf8');
  const bak = fs.readFileSync(path.join(DIR, 'client.js.bak-v1.3.3-prefix'), 'utf8');
  const buggyProven = await run('PRE-FIX(buggy)', bak, false);
  const fixedProven = await run('PATCHED(fixed)', orig, true);
  const pass = buggyProven && fixedProven;
  console.log('\n' + (pass ? 'ALL PASS — regression reproduced on pre-fix and eliminated in patched build' : 'FAILURE(S)'));
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('CRASH:', e && e.stack ? e.stack : e); process.exit(2); });