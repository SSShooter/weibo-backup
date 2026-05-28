const http = require('http');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const PORT = 3456;
const db = new Database(path.join(__dirname, 'weibo_backup.db'), { readonly: true });

// Load UID from .env
const envPath = path.join(__dirname, '.env');
let UID = '';
if (fs.existsSync(envPath)) {
  const env = Object.fromEntries(
    fs.readFileSync(envPath, 'utf-8').split('\n').filter(Boolean).map(line => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    })
  );
  UID = env.UID || '';
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/api/posts') {
    const page = parseInt(url.searchParams.get('page') || '1');
    const limit = parseInt(url.searchParams.get('limit') || '20');
    const q = url.searchParams.get('q') || '';
    const offset = (page - 1) * limit;

    const yearStart = url.searchParams.get('year_start') || '';
    const yearEnd = url.searchParams.get('year_end') || '';
    let total, rows;
    const conditions = [];
    const params = [];
    if (q) {
      const like = `%${q}%`;
      conditions.push("(text_raw LIKE ? OR text LIKE ? OR (retweeted_status IS NOT NULL AND retweeted_status LIKE ?))");
      params.push(like, like, like);
    }
    if (yearStart) {
      conditions.push("created_at_ts >= ?");
      params.push(Math.floor(new Date(`${yearStart}-01-01`).getTime() / 1000));
    }
    if (yearEnd) {
      conditions.push("created_at_ts < ?");
      params.push(Math.floor(new Date(`${parseInt(yearEnd) + 1}-01-01`).getTime() / 1000));
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    total = db.prepare(`SELECT COUNT(*) as c FROM posts ${where}`).get(...params).c;
    rows = db.prepare(`SELECT * FROM posts ${where} ORDER BY created_at_ts DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ total, page, limit, pages: Math.ceil(total / limit), data: rows }));
  } else if (url.pathname === '/api/config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ uid: UID }));
  } else if (url.pathname === '/api/years') {
    const rows = db.prepare("SELECT DISTINCT CAST(strftime('%Y', created_at_ts, 'unixepoch') AS INTEGER) AS year FROM posts WHERE created_at_ts IS NOT NULL ORDER BY year DESC").all();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(rows.map(r => r.year)));
  } else if (url.pathname.startsWith('/images/')) {
    const filePath = path.join(__dirname, decodeURIComponent(url.pathname));
    if (fs.existsSync(filePath)) {
      const ext = path.extname(filePath).toLowerCase();
      const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8'));
  }
});

server.listen(PORT, () => {
  console.log(`Weibo Viewer running at http://localhost:${PORT}`);
});
