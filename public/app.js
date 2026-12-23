const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x) => `${x > 0 ? '+' : x < 0 ? '-' : ''}${Math.abs(x) >= 10 ? Math.round(Math.abs(x)) : Math.abs(x).toFixed(1)}%`;
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const utc = (iso) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
let current = null;

/* ---------- note ---------- */

function cited(text, facts) {
  let h = esc(text);
  for (const m of [...text.matchAll(/\[(\d+)\]/g)]) {
    const f = facts[Number(m[1]) - 1];
    if (!f) continue;
    h = h.replace(`${esc(f.display)} [${f.n}]`, `<span class="val">${esc(f.display)}</span><sup class="c" data-n="${f.n}">${f.n}</sup>`);
  }
  return h;
}

function chart(r) {
  const W = 560, H = 260, P = { l: 46, r: 12, t: 14, b: 26 };
  const cs = r.candles;
  const t0 = cs[0][0], t1 = cs[cs.length - 1][0] + 3600;
  const x = (t) => P.l + ((t - t0) / (t1 - t0)) * (W - P.l - P.r);
  const base = r.move.open;
  const tok = cs.map((c) => [c[0] + 1800, Math.log(c[4] / base)]);
  const solBase = (r.sol || []).find((c) => c[0] >= r.move.start)?.[1];
  const sol = solBase ? r.sol.filter((c) => c[0] >= t0).map((c) => [c[0] + 1800, Math.log(c[1] / solBase)]) : [];
  const ys = [...tok, ...sol].map((p) => p[1]);
  const lo = Math.min(...ys, 0), hi = Math.max(...ys, 0);
  const pad = (hi - lo) * 0.08 || 0.05;
  const y = (v) => P.t + ((hi + pad - v) / (hi - lo + 2 * pad)) * (H - P.t - P.b);
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const ticks = [lo, 0, hi].filter((v, i, a) => a.findIndex((w) => Math.abs(w - v) < (hi - lo) * 0.12) === i);
  const hours = [];
  for (let t = Math.ceil(t0 / 21600) * 21600; t < t1; t += 21600) hours.push(t);
  const col = r.move.up ? 'var(--up)' : 'var(--down)';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hourly price, the move shaded">
    <rect x="${x(r.move.start)}" y="${P.t}" width="${x(r.move.end) - x(r.move.start)}" height="${H - P.t - P.b}" fill="${r.move.up ? '#d9f0e3' : '#fbe2dc'}" />
    ${ticks.map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#e4e0d5" /><text x="${P.l - 6}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="#6b6a63">${pct((Math.exp(v) - 1) * 100)}</text>`).join('')}
    ${hours.map((t) => `<text x="${x(t)}" y="${H - 8}" font-size="11" text-anchor="middle" fill="#6b6a63">${new Date(t * 1000).toISOString().slice(11, 16)}</text>`).join('')}
    ${sol.length ? `<path d="${path(sol)}" fill="none" stroke="#8a8a80" stroke-width="2" stroke-dasharray="5 4" />` : ''}
    <path d="${path(tok)}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round" />
  </svg>
  <div class="legend"><span><i style="background:${col}"></i>$${esc(r.symbol)}, from the start of the move</span>${sol.length ? '<span><i style="background:#8a8a80"></i>SOL, same scale</span>' : ''}<span>shaded: the move · hourly candles, CoinGecko</span></div>`;
}

function renderNote(r) {
  current = r;
  const el = $('#note');
  el.classList.remove('hidden');
  const L = r.note.lines;
  const causes = L.filter((l) => l.kind === 'cause');
  const ruled = L.filter((l) => l.kind === 'ruled' || l.kind === 'untested');
  const used = new Set([...r.note.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  el.innerHTML = `
    <div class="nhead">
      ${r.image ? `<img src="${esc(r.image)}" alt="" />` : ''}
      <div><h2>${esc(r.name)} <span class="${r.move.up ? 'up' : 'down'}">${pct(r.move.pct)}</span></h2>
      <div class="meta">$${esc(r.symbol)} · ${esc(r.pool.name)} on ${esc(r.pool.dex)} · note written ${utc(r.generatedAt)} · ${esc(r.by || '')}</div></div>
    </div>
    <div class="nbody">
      <div>
        <p class="headline">${cited(L[0].text, r.facts)}</p>
        ${causes.map((l) => `<p class="cause"><span class="k">${l.id === 'none' ? 'No clear cause' : 'Likely cause · ' + esc(l.title)}</span>${cited(l.text, r.facts)}</p>`).join('')}
        ${L.filter((l) => l.kind === 'since' || l.kind === 'context').map((l) => `<p class="${l.kind}">${cited(l.text, r.facts)}</p>`).join('')}
        <h3>Checked and ruled out</h3>
        <ul class="ruled">${ruled.map((l) => `<li class="${l.kind === 'untested' ? 'u' : ''}"><b>${esc(l.title)}</b>${l.kind === 'untested' ? '<em>(could not test)</em> ' : ''}${cited(l.text, r.facts)}</li>`).join('')}</ul>
        <div class="actions">
          <span class="badge ${r.verify.ok ? '' : 'bad'}">${r.verify.ok ? `✓ all ${r.verify.numbers} numbers trace to a source` : `✗ grounding check failed`}</span>
          <button class="ghost" id="copy">Copy note</button>
          <a href="/?note=${esc(r.id)}">Link</a>
        </div>
      </div>
      <div>
        <div class="chart">${chart(r)}</div>
        <h3>What the agent did</h3>
        <ol class="steps">${r.steps.map((s) => `<li class="${s.tool === 'decide' ? 'decide' : ''}"><b>${esc(s.tool)}</b> ${esc(s.result)}</li>`).join('')}</ol>
      </div>
    </div>
    <h3>Receipts</h3>
    <table class="receipts"><tr><th>#</th><th>Fact</th><th>Value</th><th>Source</th></tr>
      ${r.facts.filter((f) => used.has(f.n)).map((f) => `<tr id="f${f.n}"><td>${f.n}</td><td>${esc(f.label)}${f.derived ? `<div class="hint">${esc(f.derived)}</div>` : ''}</td><td><b>${esc(f.display)}</b></td><td>${esc(f.src?.api)} <code>${esc(f.src?.call)}</code><div class="hint">${f.src?.at ? utc(f.src.at) : ''}</div></td></tr>`).join('')}
    </table>
    <p class="fine">Data provided by <a href="https://www.coingecko.com?utm_source=because&utm_medium=referral" target="_blank" rel="noopener">CoinGecko</a>. Solana facts read from mainnet RPC. Not financial advice.</p>`;
  $('#copy').onclick = () => {
    const src = r.facts.filter((f) => used.has(f.n)).map((f) => `[${f.n}] ${f.src?.api} ${f.src?.call}`).join('\n');
    void navigator.clipboard.writeText(`${r.note.text}\n\nSources:\n${src}`);
    $('#copy').textContent = 'Copied';
  };
  document.querySelectorAll('.nrow').forEach((n) => n.classList.toggle('on', n.dataset.id === r.id));
}

document.addEventListener('mouseover', (e) => {
  const c = e.target.closest('sup.c');
  const pop = $('#pop');
  if (!c || !current) { pop.classList.add('hidden'); return; }
  const f = current.facts[Number(c.dataset.n) - 1];
  pop.innerHTML = `<b>[${f.n}] ${esc(f.label)}: ${esc(f.display)}</b><code>${esc(f.src?.api)} ${esc(f.src?.call)}</code>${f.derived ? `<div class="d">${esc(f.derived)}</div>` : ''}<div class="d">fetched ${f.src?.at ? utc(f.src.at) : ''}</div>`;
  const b = c.getBoundingClientRect();
  pop.style.left = `${Math.min(window.innerWidth - 440, b.left)}px`;
  pop.style.top = `${b.bottom + 8}px`;
  pop.classList.remove('hidden');
});
document.addEventListener('click', (e) => {
  const c = e.target.closest('sup.c');
  if (!c) return;
  const row = document.getElementById(`f${c.dataset.n}`);
  document.querySelectorAll('.receipts tr.hl').forEach((x) => x.classList.remove('hl'));
  row?.classList.add('hl');
  row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

async function openNote(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]+$/.test(id)) return;
  const r = await fetch(`/api/note/${encodeURIComponent(id)}`).then((x) => x.json());
  if (r.error) return;
  renderNote(r);
  history.replaceState(null, '', `/?note=${encodeURIComponent(id)}`);
}

/* ---------- feed + agent ---------- */

async function loadNotes() {
  const notes = await fetch('/api/notes').then((r) => r.json());
  $('#notes').innerHTML = notes.length ? notes.map((n) => `
    <button class="nrow ${current?.id === n.id ? 'on' : ''}" data-id="${esc(n.id)}">
      ${n.image ? `<img src="${esc(n.image)}" alt="" />` : '<span class="ph"></span>'}
      <span><span class="t">$${esc(n.symbol)}</span> <span class="v">${esc(n.verdict)}</span><br /><span class="by">${ago(n.generatedAt)} · ${esc(n.by)} · ${n.grounded ? `${n.numbers} numbers sourced` : 'grounding failed'}</span></span>
      <span class="p ${n.pct > 0 ? 'up' : 'down'}">${pct(n.pct)}</span>
    </button>`).join('') : '<p class="hint">No notes yet. The watcher writes its first ones a minute or two after start.</p>';
  document.querySelectorAll('.nrow').forEach((b) => (b.onclick = () => { openNote(b.dataset.id); window.scrollTo({ top: $('#note').offsetTop - 80, behavior: 'smooth' }); }));
  return notes;
}

async function loadAgent() {
  const a = await fetch('/api/agent').then((r) => r.json());
  $('#agentState').innerHTML = `
    <div><b><span class="dot ${a.running ? '' : 'off'}"></span>${a.running ? (a.busy ? 'Investigating' : 'Watching') : 'Off'}</b>status</div>
    <div><b>${a.scans} scans · ${a.explained} notes</b>since start</div>
    <div><b>${a.lastScan ? ago(a.lastScan) : 'not yet'}</b>last scan</div>
    <div><b>${a.nextScan ? a.nextScan.slice(11, 16) + ' UTC' : '–'}</b>next scan</div>`;
  $('#agentLog').innerHTML = a.log.map((e) => `<li class="${e.msg.startsWith('  ') ? 'step' : ''}"><time>${e.at.slice(11, 19)}</time>${esc(e.msg.trim())}</li>`).join('');
  return a;
}

$('#scanNow').onclick = async () => { await fetch('/api/agent/scan', { method: 'POST' }); setTimeout(loadAgent, 500); };

$('#ask').onsubmit = async (e) => {
  e.preventDefault();
  const mint = $('#mint').value.trim();
  if (!mint) return;
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  $('#askStatus').textContent = 'Investigating: token, pools, hourly candles, SOL, large trades, Solana mint account… (about 20 seconds on the public API)';
  try {
    const r = await fetch(`/api/explain?mint=${encodeURIComponent(mint)}`).then((x) => x.json());
    if (r.error) $('#askStatus').textContent = r.error;
    else if (r.status === 'quiet') $('#askStatus').textContent = `$${r.symbol}: no hourly move over 8% in the last 24 hours, nothing to explain.`;
    else { $('#askStatus').textContent = ''; renderNote(r); history.replaceState(null, '', `/?note=${encodeURIComponent(r.id)}`); loadNotes(); }
  } finally { btn.disabled = false; }
};

const q = new URLSearchParams(location.search);
const notes = await loadNotes();
loadAgent();
if (q.get('note')) openNote(q.get('note'));
else if (q.get('mint')) { $('#mint').value = q.get('mint'); $('#ask').requestSubmit(); }
else if (notes[0]) void openNote(notes[0].id);
setInterval(() => { void loadAgent().catch(console.error); void loadNotes().catch(console.error); }, 10_000);
