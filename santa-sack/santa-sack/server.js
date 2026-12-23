// Santa's prize sack: no dependencies, one process, state in one JSON file.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const DIR = process.env.DATA_DIR || VOLUME || path.join(__dirname, 'data');
const FILE = path.join(DIR, 'sack.json');
const TEMPORARY = !process.env.DATA_DIR && !VOLUME && !!process.env.RAILWAY_ENVIRONMENT_NAME;
const PRIZES = JSON.parse(fs.readFileSync(path.join(__dirname, 'prizes.json'), 'utf8'));
const page = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const SACK = page('sack.html'), ADMIN = page('admin.html');

fs.mkdirSync(DIR, { recursive: true });
// wins: [{key, id, name, at, round}]. When the sack empties, round goes up and every prize is back in.
let state = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8'))
  : { secret: crypto.randomBytes(32).toString('hex'), round: 1, wins: [] };
function commit(change) { // save first, then use: a failed save changes nothing
  const next = structuredClone(state), result = change(next);
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(next, null, 1));
  fs.renameSync(FILE + '.tmp', FILE);
  state = next;
  return result;
}

const left = s => {
  const out = new Set(s.wins.filter(w => w.round === s.round).map(w => w.id));
  return Object.keys(PRIZES).filter(id => !out.has(id));
};
const refill = s => { if (!left(s).length) s.round++; };
if (!Object.keys(PRIZES).length) throw new Error('prizes.json is empty');
commit(s => {
  const name = 'Katelin';
  const keep = 'Lunch on the boss: Manager takes you out for a sit-down lunch';
  const tidy = t => String(t).toLowerCase().replace(/[^a-z0-9£]/g, '');
  const theirs = s.wins.filter(w => tidy(w.name) === tidy(name));
  const match = theirs.filter(w => tidy(PRIZES[w.id]).includes(tidy(keep)));
  if (new Set(match.map(w => w.id)).size === 1) {
    s.wins = s.wins.filter(w => !theirs.includes(w) || w === match[0]);
    console.log('REMOVE PICKS: done.', name, 'keeps', PRIZES[match[0].id], '- removed', theirs.length - 1);
  } else console.log('REMOVE PICKS: nothing removed.', name, 'has', theirs.length, 'picks,', match.length, 'match. Names on the site:', [...new Set(s.wins.map(w => w.name))].join(', '));
});
});
const winners = () => state.wins.map(w => ({ id: w.key, name: w.name, at: w.at, prize: PRIZES[w.id] ?? w.id })).reverse();
const overview = () => ({ inSack: left(state).map(id => PRIZES[id]), wins: winners() });

const admin = () => ({ ...overview(), temporary: TEMPORARY });

// Admin session: a signed expiry in a cookie. Changing the password signs everyone out.
const hash = s => crypto.createHash('sha256').update(s).digest();
const sign = exp => crypto.createHmac('sha256', state.secret + PASSWORD).update(String(exp)).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));
function isAdmin(req) {
  const m = /(?:^|;\s*)sack=(\d+)\.([0-9a-f]+)/.exec(req.headers.cookie || '');
  return !!m && +m[1] > Date.now() && same(m[2], sign(m[1]));
}
let misses = []; // at most 10 wrong passwords in 5 minutes

const HEAD = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex, nofollow'
};
const send = (res, code, body, type = 'application/json', extra = {}) => {
  res.writeHead(code, { ...HEAD, 'Content-Type': type + '; charset=utf-8', ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = req => new Promise((ok, no) => {
  let b = '';
  req.setEncoding('utf8');
  req.on('data', c => { b += c; if (b.length > 50000) { no(Object.assign(new Error('Too long'), { code: 413 })); req.destroy(); } });
  req.on('end', () => { try { const v = JSON.parse(b || '{}'); ok(v && typeof v === 'object' ? v : {}); } catch { no(Object.assign(new Error('Bad request'), { code: 400 })); } });
  req.on('error', no);
});

async function handle(req, res) {
  const url = new URL(req.url, 'http://x').pathname, post = req.method === 'POST';
  if (!post && req.method !== 'GET') return send(res, 405, { error: 'Not allowed' });
  if (url === '/health') return send(res, 200, { ok: true });
  // JSON-only posts, so another site cannot send one with a plain form
  if (post && !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'Bad request' });
  const body = post ? await readBody(req) : {};

  if (url === '/' && !post) return send(res, 200, SACK, 'text/html');
  if (url === '/api/sack' && !post) return send(res, 200, overview());
  if (url === '/api/pull' && post) {
    const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 60) return send(res, 400, { error: 'Type your name first.' });
    // No await inside, so two pulls at once can never get the same prize
    const round = state.round, won = commit(s => {
      const pool = left(s), id = pool[crypto.randomInt(pool.length)];
      s.wins.push({ key: crypto.randomUUID(), id, name, at: Date.now(), round: s.round });
      refill(s);
      return id;
    });
    return send(res, 200, { prize: PRIZES[won], refilled: state.round !== round, sack: overview() });
  }

  if (url === '/admin' && !post) return send(res, 200, ADMIN, 'text/html');
  if (!url.startsWith('/api/admin')) return send(res, 404, { error: 'Not found' });

  if (PASSWORD.length < 10) return send(res, 503, { error: 'Set an ADMIN_PASSWORD variable of at least 10 characters in Railway, then redeploy.' });
  if (url === '/api/admin/login' && post) {
    misses = misses.filter(t => t > Date.now() - 300000);
    if (misses.length >= 10) return send(res, 429, { error: 'Too many wrong passwords. Try again in five minutes.' });
    if (!same(String(body.password ?? ''), PASSWORD)) { misses.push(Date.now()); return send(res, 401, { error: 'That password isn’t right.' }); }
    const exp = Date.now() + 14 * 864e5, secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, admin(), undefined, { 'Set-Cookie': `sack=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1209600${secure}` });
  }
  if (!isAdmin(req)) return send(res, 401, { error: 'Please sign in.' });
  if (url === '/api/admin' && !post) return send(res, 200, admin());
  if (!post) return send(res, 404, { error: 'Not found' });

  if (url === '/api/admin/putback') commit(s => { s.wins = s.wins.filter(w => w.key !== body.id); });
  else if (url === '/api/admin/reset') commit(s => { s.wins = []; s.round = 1; });
  else return send(res, 404, { error: 'Not found' });
  return send(res, 200, admin());
}

http.createServer((req, res) => handle(req, res).catch(e => {
  if (!e.code || typeof e.code !== 'number') console.error(e);
  if (!res.headersSent && !res.destroyed) send(res, typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Something went wrong, so nothing was changed. Try again.' });
})).listen(PORT, () => {
  console.log(`Santa's sack is open on port ${PORT}. Saving to ${FILE}`);
  if (TEMPORARY) console.warn('No volume attached: winners will be lost at the next deploy.');
});
