// CarbonGate — CBAM compliance workspace for SME importers (self-contained Express app)
const express = require('express');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/carbongate-data' : path.join(__dirname, '..', 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'carbongate.db'));

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS workspaces (slug TEXT PRIMARY KEY, company TEXT NOT NULL, ets_price REAL DEFAULT 80, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS goods (id INTEGER PRIMARY KEY AUTOINCREMENT, ws TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, cn_code TEXT DEFAULT '', supplier TEXT DEFAULT '', country TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS shipments (id INTEGER PRIMARY KEY AUTOINCREMENT, good_id INTEGER NOT NULL, quarter TEXT NOT NULL, tonnes REAL NOT NULL);
CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, good_id INTEGER NOT NULL, token TEXT UNIQUE NOT NULL, status TEXT DEFAULT 'sent', emissions REAL, carbon_price_paid REAL DEFAULT 0, contact TEXT DEFAULT '', submitted_at TEXT);
`);

// Illustrative default embedded-emissions values (tCO2e per tonne), deliberately conservative like CBAM defaults
const CATS = {
  steel:       { label: 'Iron & steel',   def: 2.4 },
  aluminium:   { label: 'Aluminium',      def: 9.5 },
  cement:      { label: 'Cement',         def: 0.8 },
  fertilisers: { label: 'Fertilisers',    def: 2.6 },
  hydrogen:    { label: 'Hydrogen',       def: 10.0 },
  electricity: { label: 'Electricity',    def: 0.7 },
};
const THRESHOLD = 50; // tonnes/year de-minimis (electricity & hydrogen excluded)

const q = {
  ws: db.prepare('SELECT * FROM workspaces WHERE slug=?'),
  newWs: db.prepare('INSERT INTO workspaces (slug, company, ets_price) VALUES (?,?,?)'),
  setPrice: db.prepare('UPDATE workspaces SET ets_price=? WHERE slug=?'),
  goods: db.prepare('SELECT * FROM goods WHERE ws=? ORDER BY id'),
  good: db.prepare('SELECT * FROM goods WHERE id=? AND ws=?'),
  addGood: db.prepare('INSERT INTO goods (ws, name, category, cn_code, supplier, country) VALUES (?,?,?,?,?,?)'),
  ships: db.prepare('SELECT * FROM shipments WHERE good_id=? ORDER BY quarter'),
  addShip: db.prepare('INSERT INTO shipments (good_id, quarter, tonnes) VALUES (?,?,?)'),
  reqFor: db.prepare('SELECT * FROM requests WHERE good_id=? ORDER BY id DESC LIMIT 1'),
  newReq: db.prepare('INSERT INTO requests (good_id, token) VALUES (?,?)'),
  reqByToken: db.prepare('SELECT r.*, g.name AS good_name, g.category, g.supplier, g.ws FROM requests r JOIN goods g ON g.id=r.good_id WHERE token=?'),
  submitReq: db.prepare(`UPDATE requests SET status='submitted', emissions=?, carbon_price_paid=?, contact=?, submitted_at=datetime('now') WHERE token=?`),
};

function seed() {
  if (q.ws.get('demo')) return;
  q.newWs.run('demo', 'Baltic Fasteners GmbH', 82);
  const g1 = q.addGood.run('demo', 'Stainless bolts M8-M16', 'steel', '7318 15 95', 'Wuxi Metal Co.', 'China').lastInsertRowid;
  const g2 = q.addGood.run('demo', 'Extruded aluminium profiles', 'aluminium', '7604 29 10', 'Anadolu Alüminyum', 'Türkiye').lastInsertRowid;
  const g3 = q.addGood.run('demo', 'Portland cement (bagged)', 'cement', '2523 29 00', 'Atlas Cem', 'Serbia').lastInsertRowid;
  q.addShip.run(g1, '2026-Q1', 34); q.addShip.run(g1, '2026-Q2', 41);
  q.addShip.run(g2, '2026-Q1', 12); q.addShip.run(g2, '2026-Q2', 18);
  q.addShip.run(g3, '2026-Q2', 25);
  const t = 'DEMO-SUPPLIER-2026';
  q.newReq.run(g1, t);
  q.submitReq.run(1.82, 12, 'quality@wuximetal.example', t);
}
seed();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const eur = (n) => '€' + Math.round(n).toLocaleString('en-IE');
const CSS = `
:root{--bg:#f6f8f4;--panel:#ffffff;--line:#dde5d8;--ink:#1c2a1e;--dim:#5f7261;--green:#1d7a4f;--green-dark:#12532f;--soft:#e3f2e9;--amber:#b7791f;--amber-soft:#fbf1dc;--red:#b3402e;--red-soft:#f9e6e2;--font:"Avenir Next","Segoe UI",-apple-system,Helvetica,Arial,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--font);line-height:1.55}
a{color:var(--green);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1020px;margin:0 auto;padding:0 22px}
nav{background:var(--green-dark);color:#fff}
nav .wrap{display:flex;align-items:center;gap:22px;height:60px}
.logo{font-weight:800;font-size:1.15rem;color:#fff;display:flex;align-items:center;gap:9px}
.logo:hover{text-decoration:none}
.leaf{width:24px;height:24px;border-radius:50%;background:#7ee2ae;color:var(--green-dark);display:inline-flex;align-items:center;justify-content:center;font-size:.85rem}
nav a.nl{color:#cfe8d8}
.spacer{flex:1}
.btn{display:inline-block;background:var(--green);color:#fff;font-weight:700;padding:10px 18px;border-radius:8px;border:none;font-size:.95rem;cursor:pointer;font-family:var(--font)}
.btn:hover{filter:brightness(1.08);text-decoration:none}
.btn.ghost{background:transparent;border:1.5px solid var(--line);color:var(--ink)}
nav .btn.ghost{color:#fff;border-color:#3f7a58}
.btn.small{padding:6px 12px;font-size:.85rem}
.hero{background:linear-gradient(160deg,var(--green-dark),#1d7a4f 130%);color:#fff;padding:76px 0 66px}
.hero h1{font-size:2.7rem;line-height:1.12;letter-spacing:-.02em;margin:0 0 16px;max-width:660px}
.hero h1 em{font-style:normal;color:#7ee2ae}
.hero p{color:#cfe8d8;font-size:1.15rem;max-width:580px;margin:0 0 26px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:24px;margin-top:18px}
.panel h3{margin-top:0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:16px;margin-top:26px}
.kicker{text-transform:uppercase;letter-spacing:.12em;font-size:.75rem;font-weight:700;color:var(--green);margin:40px 0 6px}
h2.t{font-size:1.7rem;margin:0 0 10px;letter-spacing:-.01em}
input,select{width:100%;padding:10px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:.95rem;font-family:var(--font);background:#fff;color:var(--ink)}
input:focus,select:focus{outline:none;border-color:var(--green)}
label.f{display:block;font-weight:700;font-size:.85rem;margin:12px 0 5px;color:var(--dim)}
table{width:100%;border-collapse:collapse;font-size:.92rem}
th{text-align:left;color:var(--dim);font-size:.75rem;text-transform:uppercase;letter-spacing:.06em;padding:8px 10px;border-bottom:1.5px solid var(--line)}
td{padding:10px;border-bottom:1px solid var(--line)}
.tag{display:inline-block;padding:2px 10px;border-radius:99px;font-size:.75rem;font-weight:700}
.tag.green{background:var(--soft);color:var(--green)}.tag.amber{background:var(--amber-soft);color:var(--amber)}.tag.red{background:var(--red-soft);color:var(--red)}
.bignum{font-size:2rem;font-weight:800;color:var(--green-dark)}
.statgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px;margin-top:18px}
.statrow{display:flex;gap:40px;flex-wrap:wrap;margin-top:36px}
.statrow b{display:block;font-size:1.6rem;color:#7ee2ae}
.statrow span{color:#cfe8d8;font-size:.88rem}
.gauge{height:10px;background:#e8eee4;border-radius:99px;overflow:hidden}
.gauge i{display:block;height:100%;background:var(--amber)}
.footer{color:var(--dim);font-size:.85rem;border-top:1px solid var(--line);margin-top:70px;padding:30px 0}
.notice{background:var(--soft);color:var(--green-dark);padding:12px 16px;border-radius:9px;font-size:.92rem;margin-top:14px}
.warn{background:var(--amber-soft);color:var(--amber);padding:12px 16px;border-radius:9px;font-size:.92rem;margin-top:14px}
pre.md{white-space:pre-wrap;font-family:var(--font);font-size:.97rem}
@media(max-width:640px){.hero h1{font-size:2rem}}
`;
const page = (title, body, ws) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<meta name="description" content="CarbonGate — the CBAM compliance workspace for SME importers. Track covered goods, collect supplier emissions data, and estimate certificate costs before they surprise you.">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='11' fill='%2312532f'/><path d='M12 5c3 2 5 4.5 5 8a5 5 0 01-10 0c0-3.5 2-6 5-8z' fill='%237ee2ae'/></svg>">
<style>${CSS}</style></head><body>
<nav><div class="wrap"><a class="logo" href="/"><span class="leaf">✿</span>CarbonGate</a>
${ws ? `<a class="nl" href="/w/${esc(ws)}">Dashboard</a><a class="nl" href="/w/${esc(ws)}/declaration">Declaration</a>` : ''}
<div class="spacer"></div><a class="nl" href="/whitepaper">Whitepaper</a><a class="btn ghost small" href="/#start">New workspace</a></div></nav>
${body}
<div class="footer"><div class="wrap"><b style="color:var(--ink)">CarbonGate</b> — CBAM without the spreadsheet panic. Demo deployment: illustrative default values; not tax or customs advice; data may reset periodically. <a href="/w/demo">Explore the demo →</a></div></div>
</body></html>`;

// per-good computation
function computeGood(g, etsPrice) {
  const ships = q.ships.all(g.id);
  const tonnes = ships.reduce((s, x) => s + x.tonnes, 0);
  const req = q.reqFor.get(g.id);
  const hasActual = req && req.status === 'submitted' && req.emissions != null;
  const def = CATS[g.category].def * 1.2; // conservative markup on defaults
  const factor = hasActual ? req.emissions : def;
  const emissions = tonnes * factor;
  const rebate = hasActual ? tonnes * (req.carbon_price_paid || 0) : 0; // carbon price already paid abroad
  const cost = Math.max(emissions * etsPrice - rebate, 0);
  const defCost = Math.max(tonnes * def * etsPrice, 0);
  return { tonnes, req, hasActual, factor, def, emissions, cost, defCost, savings: hasActual ? defCost - cost : 0, ships };
}

const app = express();
app.use(express.urlencoded({ extended: true }));

app.get('/', (req, res) => {
  res.send(page('CarbonGate — CBAM compliance for SME importers', `
<div class="hero"><div class="wrap">
<h1>CBAM is here.<br>Don't pay the <em>default-value penalty.</em></h1>
<p>Since January 1, 2026, EU importers of steel, aluminium, cement, fertilisers, hydrogen and electricity owe carbon certificates on embedded emissions. Miss real supplier data and you're billed on defaults set 15–25% high. CarbonGate tracks your goods, chases supplier data, and shows the bill before it lands.</p>
<a class="btn" href="#start" style="background:#7ee2ae;color:#12532f">Start your CBAM workspace</a> &nbsp; <a class="btn ghost" href="/w/demo" style="color:#fff">See live demo</a>
<div class="statrow">
<div><b>Jan 1, 2026</b><span>definitive regime in force</span></div>
<div><b>50 t/yr</b><span>de-minimis exemption — know if you're under it</span></div>
<div><b>+15–25%</b><span>default values vs actual emissions</span></div>
<div><b>2027</b><span>first declarations due on 2026 imports</span></div>
</div></div></div>
<div class="wrap">
<div class="kicker">How it works</div><h2 class="t">From customs chaos to one clear number</h2>
<div class="grid">
<div class="panel"><h3>1 · Register your goods</h3><p style="color:var(--dim)">Log each imported product with its CBAM category, CN code, supplier and quarterly tonnage.</p></div>
<div class="panel"><h3>2 · Chase supplier data — automatically</h3><p style="color:var(--dim)">Send each supplier a simple link. They enter verified emissions per tonne and any carbon price already paid. No accounts, no PDFs.</p></div>
<div class="panel"><h3>3 · See your exposure</h3><p style="color:var(--dim)">Threshold tracking against the 50-tonne exemption, estimated certificate cost at live ETS prices, and the savings actual data earns vs defaults.</p></div>
</div>
<div class="kicker" id="start">Start now</div><h2 class="t">Create your workspace</h2>
<div class="panel" style="max-width:460px">
<form method="post" action="/workspaces">
<label class="f">Company name</label><input name="company" required maxlength="80" placeholder="Baltic Fasteners GmbH">
<label class="f">ETS price assumption (€/tCO₂)</label><input name="ets" type="number" step="0.5" value="80">
<p style="color:var(--dim);font-size:.85rem">Private workspace URL, no signup. Free while in beta; paid plans from €49/mo.</p>
<button class="btn">Create workspace</button></form></div>
</div>`));
});

app.post('/workspaces', (req, res) => {
  const company = (req.body.company || '').trim().slice(0, 80);
  if (!company) return res.redirect('/');
  const slug = crypto.randomBytes(5).toString('hex');
  q.newWs.run(slug, company, Math.min(Math.max(parseFloat(req.body.ets) || 80, 1), 500));
  res.redirect(`/w/${slug}`);
});

function loadWs(req, res, next) {
  req.ws = q.ws.get(req.params.slug);
  if (!req.ws) return res.status(404).send(page('Not found', `<div class="wrap" style="padding-top:40px"><div class="panel">Workspace not found. <a href="/">Home</a></div></div>`));
  next();
}

app.get('/w/:slug', loadWs, (req, res) => {
  const goods = q.goods.all(req.ws.slug).map(g => ({ g, c: computeGood(g, req.ws.ets_price) }));
  const totTonnes = goods.filter(x => !['hydrogen','electricity'].includes(x.g.category)).reduce((s, x) => s + x.c.tonnes, 0);
  const totCost = goods.reduce((s, x) => s + x.c.cost, 0);
  const totEmissions = goods.reduce((s, x) => s + x.c.emissions, 0);
  const totSavings = goods.reduce((s, x) => s + x.c.savings, 0);
  const underThreshold = totTonnes < THRESHOLD && !goods.some(x => ['hydrogen','electricity'].includes(x.g.category));
  const pct = Math.min(100, Math.round(100 * totTonnes / THRESHOLD));
  res.send(page(`${req.ws.company} · CarbonGate`, `
<div class="wrap" style="padding-top:36px">
<div class="kicker">CBAM workspace</div><h2 class="t">${esc(req.ws.company)}</h2>
<p style="color:var(--dim)">Private link: <code>/w/${esc(req.ws.slug)}</code> · ETS assumption:
<form method="post" action="/w/${esc(req.ws.slug)}/price" style="display:inline-flex;gap:6px;align-items:center">
<input name="ets" type="number" step="0.5" value="${req.ws.ets_price}" style="width:90px;padding:4px 8px"> €/tCO₂ <button class="btn small ghost">Update</button></form></p>
<div class="statgrid">
<div class="panel"><div style="color:var(--dim);font-size:.85rem">CBAM tonnes (annual, threshold goods)</div><div class="bignum">${totTonnes.toFixed(1)} t</div>
<div class="gauge" style="margin-top:8px"><i style="width:${pct}%;${totTonnes >= THRESHOLD ? 'background:var(--red)' : ''}"></i></div>
<div style="color:var(--dim);font-size:.8rem;margin-top:6px">${underThreshold ? `Under the 50 t de-minimis — currently exempt, keep tracking` : `Above 50 t — full CBAM obligations apply`}</div></div>
<div class="panel"><div style="color:var(--dim);font-size:.85rem">Estimated embedded emissions</div><div class="bignum">${totEmissions.toFixed(0)} tCO₂e</div><div style="color:var(--dim);font-size:.8rem;margin-top:6px">actuals where supplied, else defaults +20%</div></div>
<div class="panel"><div style="color:var(--dim);font-size:.85rem">Estimated certificate cost</div><div class="bignum">${eur(totCost)}</div><div style="color:var(--dim);font-size:.8rem;margin-top:6px">at €${req.ws.ets_price}/tCO₂, net of carbon price paid abroad</div></div>
<div class="panel"><div style="color:var(--dim);font-size:.85rem">Saved by real supplier data</div><div class="bignum" style="color:var(--green)">${eur(totSavings)}</div><div style="color:var(--dim);font-size:.8rem;margin-top:6px">vs paying default values</div></div>
</div>
${underThreshold ? `<div class="notice">✓ You're under the 50-tonne annual threshold, so you're currently exempt from CBAM obligations — CarbonGate keeps watch so you know the moment growth changes that.</div> ` : `<div class="warn">Above the de-minimis: you need authorised CBAM declarant status and will surrender certificates on 2026 imports in 2027. The numbers below are your planning estimate.</div>`}
<div class="panel"><h3>Imported goods</h3>
<table><tr><th>Product</th><th>Category / CN</th><th>Supplier</th><th>Tonnes</th><th>Emissions basis</th><th>Est. cost</th><th></th></tr>
${goods.map(({ g, c }) => `<tr>
<td><b>${esc(g.name)}</b></td>
<td style="color:var(--dim)">${CATS[g.category].label}<br><span style="font-size:.8rem">${esc(g.cn_code)}</span></td>
<td style="color:var(--dim)">${esc(g.supplier)}<br><span style="font-size:.8rem">${esc(g.country)}</span></td>
<td>${c.tonnes.toFixed(1)}</td>
<td>${c.hasActual ? `<span class="tag green">actual · ${c.factor} tCO₂e/t</span>` : `<span class="tag amber">default · ${c.factor.toFixed(2)} tCO₂e/t</span>`}</td>
<td><b>${eur(c.cost)}</b>${c.savings > 0 ? `<div style="color:var(--green);font-size:.8rem">−${eur(c.savings)} saved</div>` : ''}</td>
<td><a href="/w/${esc(req.ws.slug)}/g/${g.id}">Open →</a></td></tr>`).join('') || '<tr><td colspan="7" style="color:var(--dim)">No goods yet — add your first below.</td></tr>'}
</table>
<form method="post" action="/w/${esc(req.ws.slug)}/goods" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:flex-end">
<div style="flex:2;min-width:160px"><label class="f">Product name</label><input name="name" required></div>
<div style="min-width:140px"><label class="f">Category</label><select name="category">${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
<div style="min-width:110px"><label class="f">CN code</label><input name="cn_code" placeholder="7318 15 95"></div>
<div style="min-width:130px"><label class="f">Supplier</label><input name="supplier"></div>
<div style="min-width:100px"><label class="f">Country</label><input name="country"></div>
<button class="btn">Add good</button></form></div>
</div>`, req.ws.slug));
});

app.post('/w/:slug/price', loadWs, (req, res) => {
  q.setPrice.run(Math.min(Math.max(parseFloat(req.body.ets) || 80, 1), 500), req.ws.slug);
  res.redirect(`/w/${req.ws.slug}`);
});

app.post('/w/:slug/goods', loadWs, (req, res) => {
  const { name, category, cn_code, supplier, country } = req.body;
  if (name && CATS[category]) q.addGood.run(req.ws.slug, name.trim().slice(0, 100), category, (cn_code || '').slice(0, 20), (supplier || '').slice(0, 80), (country || '').slice(0, 40));
  res.redirect(`/w/${req.ws.slug}`);
});

app.get('/w/:slug/g/:id', loadWs, (req, res) => {
  const g = q.good.get(Number(req.params.id), req.ws.slug);
  if (!g) return res.redirect(`/w/${req.ws.slug}`);
  const c = computeGood(g, req.ws.ets_price);
  const base = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
  res.send(page(`${g.name} · CarbonGate`, `
<div class="wrap" style="padding-top:36px">
<div class="kicker"><a href="/w/${esc(req.ws.slug)}">← ${esc(req.ws.company)}</a></div>
<h2 class="t">${esc(g.name)}</h2>
<p style="color:var(--dim)">${CATS[g.category].label} · CN ${esc(g.cn_code)} · ${esc(g.supplier)}, ${esc(g.country)}</p>
<div class="statgrid">
<div class="panel"><div style="color:var(--dim);font-size:.85rem">Annual tonnage</div><div class="bignum">${c.tonnes.toFixed(1)} t</div></div>
<div class="panel"><div style="color:var(--dim);font-size:.85rem">Emissions basis</div><div class="bignum" style="font-size:1.3rem">${c.hasActual ? `Actual: ${c.factor} tCO₂e/t` : `Default: ${c.factor.toFixed(2)} tCO₂e/t`}</div>
<div style="color:var(--dim);font-size:.8rem;margin-top:6px">${c.hasActual ? `supplier-submitted ${esc(c.req.submitted_at)} · carbon price paid abroad €${c.req.carbon_price_paid}/t deducted` : 'defaults run ~15–25% above typical actuals'}</div></div>
<div class="panel"><div style="color:var(--dim);font-size:.85rem">Estimated certificate cost</div><div class="bignum">${eur(c.cost)}</div>${c.savings > 0 ? `<div style="color:var(--green);font-size:.85rem">real data saves ${eur(c.savings)} vs defaults</div>` : `<div style="color:var(--amber);font-size:.85rem">getting actual data could cut this bill</div>`}</div>
</div>
<div class="panel"><h3>Quarterly shipments</h3>
<table><tr><th>Quarter</th><th>Tonnes</th></tr>
${c.ships.map(s => `<tr><td>${esc(s.quarter)}</td><td>${s.tonnes}</td></tr>`).join('') || '<tr><td colspan="2" style="color:var(--dim)">None yet.</td></tr>'}</table>
<form method="post" action="/w/${esc(req.ws.slug)}/g/${g.id}/ship" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;align-items:flex-end">
<div><label class="f">Quarter</label><select name="quarter"><option>2026-Q1</option><option selected>2026-Q2</option><option>2026-Q3</option><option>2026-Q4</option></select></div>
<div><label class="f">Tonnes</label><input name="tonnes" type="number" step="0.1" min="0.1" required style="width:120px"></div>
<button class="btn">Add shipment</button></form></div>
<div class="panel"><h3>Supplier emissions data</h3>
${c.req ? (c.req.status === 'submitted'
    ? `<p><span class="tag green">received</span> &nbsp;${esc(c.req.contact)} submitted <b>${c.req.emissions} tCO₂e/t</b> (carbon price paid: €${c.req.carbon_price_paid}/t) on ${esc(c.req.submitted_at)}.</p>`
    : `<p><span class="tag amber">awaiting supplier</span> &nbsp;Share this link with ${esc(g.supplier) || 'your supplier'}:<br><code style="font-size:.85rem">${base}/s/${esc(c.req.token)}</code></p>`)
  : `<form method="post" action="/w/${esc(req.ws.slug)}/g/${g.id}/request"><p style="color:var(--dim)">Generate a data-request link your supplier can fill in 2 minutes — no account needed on their side.</p><button class="btn">Generate supplier link</button></form>`}
</div>
</div>`, req.ws.slug));
});

app.post('/w/:slug/g/:id/ship', loadWs, (req, res) => {
  const g = q.good.get(Number(req.params.id), req.ws.slug);
  const t = parseFloat(req.body.tonnes);
  if (g && t > 0 && /^20\d\d-Q[1-4]$/.test(req.body.quarter || '')) q.addShip.run(g.id, req.body.quarter, Math.min(t, 1e6));
  res.redirect(`/w/${req.ws.slug}/g/${req.params.id}`);
});

app.post('/w/:slug/g/:id/request', loadWs, (req, res) => {
  const g = q.good.get(Number(req.params.id), req.ws.slug);
  if (g && !q.reqFor.get(g.id)) q.newReq.run(g.id, crypto.randomBytes(8).toString('hex'));
  res.redirect(`/w/${req.ws.slug}/g/${req.params.id}`);
});

// public supplier form
app.get('/s/:token', (req, res) => {
  const r = q.reqByToken.get(req.params.token);
  if (!r) return res.status(404).send(page('Not found', `<div class="wrap" style="padding-top:40px"><div class="panel">This data request link is invalid.</div></div>`));
  if (r.status === 'submitted') return res.send(page('Thank you', `<div class="wrap" style="padding-top:40px;max-width:560px"><div class="panel"><h3>✓ Data already submitted</h3><p style="color:var(--dim)">Emissions data for <b>${esc(r.good_name)}</b> was received. You can close this page.</p></div></div>`));
  res.send(page('Supplier emissions request · CarbonGate', `
<div class="wrap" style="padding-top:40px;max-width:600px">
<div class="kicker">Supplier data request</div>
<h2 class="t">Emissions data for “${esc(r.good_name)}”</h2>
<p style="color:var(--dim)">Your EU customer needs the embedded emissions of this product for CBAM (EU carbon border) compliance. Providing verified actual values usually lowers the carbon cost applied to your product versus EU default values — keeping your product competitive.</p>
<div class="panel"><form method="post" action="/s/${esc(r.token)}">
<label class="f">Specific embedded emissions (tCO₂e per tonne of product)</label><input name="emissions" type="number" step="0.01" min="0" max="50" required placeholder="e.g. 1.82">
<label class="f">Carbon price already paid in country of origin (€/tonne of product, 0 if none)</label><input name="carbon_price" type="number" step="0.1" min="0" max="500" value="0">
<label class="f">Your contact email</label><input name="contact" type="email" required placeholder="you@company.com">
<p style="color:var(--dim);font-size:.85rem">By submitting you confirm these values reflect verified production data for this product line.</p>
<button class="btn">Submit emissions data</button></form></div></div>`));
});

app.post('/s/:token', (req, res) => {
  const r = q.reqByToken.get(req.params.token);
  const e = parseFloat(req.body.emissions);
  if (r && r.status !== 'submitted' && e >= 0 && e <= 50) {
    q.submitReq.run(e, Math.min(Math.max(parseFloat(req.body.carbon_price) || 0, 0), 500), (req.body.contact || '').slice(0, 100), r.token);
  }
  res.redirect(`/s/${req.params.token}`);
});

app.get('/w/:slug/declaration', loadWs, (req, res) => {
  const goods = q.goods.all(req.ws.slug).map(g => ({ g, c: computeGood(g, req.ws.ets_price) }));
  const totCost = goods.reduce((s, x) => s + x.c.cost, 0);
  const totEmissions = goods.reduce((s, x) => s + x.c.emissions, 0);
  res.send(page('Declaration summary · CarbonGate', `
<div class="wrap" style="padding-top:36px">
<div class="kicker"><a href="/w/${esc(req.ws.slug)}">← ${esc(req.ws.company)}</a></div>
<h2 class="t">Declaration-ready summary — 2026 imports</h2>
<p style="color:var(--dim)">A planning view of what your 2027 CBAM declaration on 2026 imports will contain. Print this page for your customs representative.</p>
<div class="panel"><table>
<tr><th>Product</th><th>CN code</th><th>Origin</th><th>Tonnes</th><th>tCO₂e/t (basis)</th><th>Embedded tCO₂e</th><th>Est. certificates</th></tr>
${goods.map(({ g, c }) => `<tr><td>${esc(g.name)}</td><td>${esc(g.cn_code)}</td><td>${esc(g.country)}</td><td>${c.tonnes.toFixed(1)}</td><td>${c.factor.toFixed(2)} (${c.hasActual ? 'actual' : 'default'})</td><td>${c.emissions.toFixed(1)}</td><td>${eur(c.cost)}</td></tr>`).join('')}
<tr><td colspan="5" style="font-weight:800">Total</td><td style="font-weight:800">${totEmissions.toFixed(1)}</td><td style="font-weight:800">${eur(totCost)}</td></tr>
</table>
<p style="color:var(--dim);font-size:.85rem;margin-bottom:0">Assumes ETS price €${req.ws.ets_price}/tCO₂. Illustrative estimate for planning — verify with your customs representative before filing. CarbonGate is not tax or customs advice.</p></div>
</div>`, req.ws.slug));
});

app.get('/whitepaper', (req, res) => {
  let md = '';
  try { md = fs.readFileSync(path.join(__dirname, '..', 'WHITEPAPER.md'), 'utf8'); } catch { md = 'Whitepaper available in the GitHub repository.'; }
  res.send(page('Whitepaper · CarbonGate', `<div class="wrap" style="padding-top:36px;max-width:760px"><div class="panel"><pre class="md">${esc(md)}</pre></div></div>`));
});

app.use((req, res) => res.status(404).send(page('Not found', `<div class="wrap" style="padding-top:60px"><div class="panel">Page not found. <a href="/">Home</a></div></div>`)));

if (require.main === module) app.listen(process.env.PORT || 3002, () => console.log('CarbonGate on :' + (process.env.PORT || 3002)));
module.exports = app;
