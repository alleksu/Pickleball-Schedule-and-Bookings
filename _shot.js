const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=9223',
  '--user-data-dir=' + path.join(__dirname, '_cdp_shot'), '--window-size=1280,1000', 'about:blank'
], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  let wsUrl;
  for (let i = 0; i < 40 && !wsUrl; i++) {
    await sleep(250);
    try {
      const list = await (await fetch('http://127.0.0.1:9223/json')).json();
      const page = list.find(t => t.type === 'page');
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch (e) {}
  }
  const ws = new WebSocket(wsUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
  const evalJs = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result && r.result.result.value; };
  await send('Page.enable');
  const shots = [
    ['https://lowcalgrounds.playserve.app/', '_ref_home.png', 3600],
    ['https://lowcalgrounds.playserve.app/schedule', '_ref_sched.png', 1000]
  ];
  for (const [url, out, h] of shots) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: h, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url });
    await sleep(5000);
    const info = await evalJs(`(() => { const s = getComputedStyle(document.body); const b = getComputedStyle(document.querySelector('h1') || document.body); return { bg: s.backgroundColor, color: s.color, font: s.fontFamily, h1font: b.fontFamily, rootBg: getComputedStyle(document.documentElement).backgroundColor, theme: document.documentElement.getAttribute('data-theme') }; })()`);
    console.log(url, JSON.stringify(info));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(__dirname, out), Buffer.from(shot.result.data, 'base64'));
  }
  ws.close();
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => chrome.kill());
