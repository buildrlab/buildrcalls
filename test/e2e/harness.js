'use strict';
// Starts the real app against a pretend call and a pretend Claude, both on this computer.
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const ROOT = path.join(__dirname, '../..');
// Eleven seconds of President Kennedy's 1961 inaugural address, which is in the public domain.
const SPEECH = path.join(ROOT, 'test/fixtures/speech.ogg');

// A call page that plays one steady note, so a recording can be checked for which call it holds.
// It buffers its sound as a webinar's video does. With the shortest buffer, a slow computer skips before we ever hear it.
const callPage = hz => `<!doctype html><title>Call ${hz}</title><body style="margin:0;background:hsl(${hz % 360} 45% 24%);color:#fff;font:600 90px sans-serif;display:grid;place-items:center;height:100vh"><div id="t"></div><script>const a=new AudioContext({latencyHint:'playback'}),o=a.createOscillator(),g=a.createGain();o.frequency.value=${hz};g.gain.value=.25;o.connect(g).connect(a.destination);o.start();setInterval(()=>t.textContent=((performance.now()/1000).toFixed(1)),100)</script>`;
const sse = events => events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
async function servers({ reply }) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const call = /^\/call\/(\d+)/.exec(req.url);
    if (call) { res.setHeader('content-type', 'text/html'); return res.end(callPage(Number(call[1]))); }
    if (req.url === '/slides') { res.setHeader('content-type', 'text/html'); return res.end('<!doctype html><title>Slides</title><style>body{margin:0;font:700 90px sans-serif;padding:80px}</style><h1></h1><script>const all=["Pricing","Margins<br>come first","Test one<br>thing<br>at a time"];let n=0;const show=()=>{document.querySelector("h1").innerHTML=all[n%3];document.body.style.background=["#fff","#fde68a","#bfdbfe"][n%3];n++};show();setInterval(show,6000)</script>'); }
    if (req.url === '/speech') { res.setHeader('content-type', 'text/html'); return res.end('<!doctype html><title>Speech</title><h1>Speech</h1><audio src="/speech.ogg" autoplay></audio>'); }
    if (req.url === '/speech.ogg') { res.setHeader('content-type', 'audio/ogg'); return res.end(fs.readFileSync(SPEECH)); }
    if (req.url.startsWith('/v1/messages')) {
      let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
        const request = JSON.parse(body), text = reply(request); seen.push(request);
        res.setHeader('content-type', 'text/event-stream');
        res.end(sse([{ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12000, output_tokens: 1 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, ...text.match(/[\s\S]{1,40}/g).map(t => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })), { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 900 } }, { type: 'message_stop' }]));
      }); return;
    }
    res.statusCode = 404; res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, seen, base: `http://127.0.0.1:${server.address().port}` };
}
function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'buildrcalls-e2e-')); }
async function launch(dir, base, data) {
  const user = path.join(dir, 'data'), videos = path.join(dir, 'videos');
  fs.mkdirSync(user, { recursive: true }); fs.mkdirSync(videos, { recursive: true });
  if (data) fs.writeFileSync(path.join(user, 'calls.json'), JSON.stringify(data));
  const env = { ...process.env, BUILDRCALLS_TEST: '1', BUILDRCALLS_CLAUDE: base, BUILDRCALLS_VIDEOS: videos }; delete env.NODE_OPTIONS;
  const app = await _electron.launch({ args: [ROOT, `--user-data-dir=${user}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  const page = await until(() => app.windows().find(w => w.url().startsWith('buildrcalls://app/renderer/')), 20000, 'the main window'), problems = [];
  page.on('pageerror', e => problems.push(e.message)); page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  await page.waitForSelector('h1');
  const service = (fn, arg) => app.evaluate(async (_electron, { fn, arg }) => (0, eval)(`(${fn})`)(globalThis.buildrcalls.service, arg), { fn: fn.toString(), arg });
  const saved = () => JSON.parse(fs.readFileSync(path.join(user, 'calls.json'), 'utf8'));
  return { app, page, service, saved, problems, user, videos };
}
async function until(check, ms = 30000, what = 'condition') { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw Error(`Timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 200)); } }
// How strong one note is in a sound file, a tenth of a second at a time (the Goertzel method). Returns the typical
// strength, and the share of the file in which the note is clearly there, so gaps in the sound show up as gaps.
function note(file, hz) {
  const wav = fs.readFileSync(file).subarray(44), size = 1600, k = 2 * Math.cos(2 * Math.PI * hz / 16000), levels = [];
  for (let at = 16000; at + size <= wav.length / 2; at += size) {
    let a = 0, b = 0;
    for (let i = 0; i < size; i++) { const v = wav.readInt16LE((at + i) * 2) / 32768 + k * a - b; b = a; a = v; }
    levels.push(Math.sqrt(Math.max(0, a * a + b * b - k * a * b)) / size * 2);
  }
  const strength = [...levels].sort((x, y) => x - y)[Math.floor(levels.length / 2)] || 0;
  return { strength, present: levels.filter(l => l > strength / 2).length / levels.length, levels: levels.map(l => Math.min(9, Math.floor(l * 36))).join('') };
}
// Ends every process of the app at once, as a power cut would. On Windows, killing one leaves the others briefly alive.
function crash(child) { if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F']); else child.kill('SIGKILL'); }
module.exports = { crash, SPEECH, servers, tempDir, launch, until, note };
