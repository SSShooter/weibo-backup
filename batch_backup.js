const https = require('https');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Load .env
const envPath = path.join(__dirname, '.env');
if (!fs.existsSync(envPath)) {
  console.error('ERROR: .env file not found. Copy .env.example to .env and fill in your cookie.');
  process.exit(1);
}
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf-8').split('\n').filter(Boolean).map(line => {
    const i = line.indexOf('=');
    return [line.slice(0, i), line.slice(i + 1)];
  })
);

// ============ CONFIG ============
const UID = env.UID;
const COOKIE = env.COOKIE;
const END_PAGE = 1573;
const DELAY_MS = 10000;
const STATE_FILE = path.join(__dirname, '.backup_state.json');
// ================================

if (!COOKIE || !UID) {
  console.error('ERROR: COOKIE and UID must be set in .env');
  process.exit(1);
}

const db = new Database(path.join(__dirname, 'weibo_backup.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY, mid TEXT, text_raw TEXT, text TEXT,
    created_at TEXT, created_at_ts INTEGER DEFAULT 0, source TEXT,
    reposts_count INTEGER DEFAULT 0, comments_count INTEGER DEFAULT 0,
    attitudes_count INTEGER DEFAULT 0, pic_ids TEXT, pic_num INTEGER DEFAULT 0,
    region_name TEXT, isLongText INTEGER DEFAULT 0, local_images TEXT,
    retweeted_status TEXT, raw_json TEXT
  )
`);
try { db.exec("ALTER TABLE posts ADD COLUMN created_at_ts INTEGER DEFAULT 0"); } catch(e) {}
try { db.exec("ALTER TABLE posts ADD COLUMN retweeted_status TEXT"); } catch(e) {}

function parseWeiboDate(dateStr) {
  if (!dateStr) return 0;
  const m = dateStr.match(/\w+ (\w+) (\d+) (\d+):(\d+):(\d+) [+-]\d{4} (\d+)/);
  if (!m) return 0;
  const months = { Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11 };
  return Math.floor(new Date(parseInt(m[6]), months[m[1]], parseInt(m[2]), parseInt(m[3]), parseInt(m[4]), parseInt(m[5])).getTime() / 1000);
}

const insert = db.prepare(`
  INSERT OR REPLACE INTO posts (id, mid, text_raw, text, created_at, created_at_ts, source,
    reposts_count, comments_count, attitudes_count, pic_ids, pic_num,
    region_name, isLongText, local_images, retweeted_status, raw_json)
  VALUES (@id, @mid, @text_raw, @text, @created_at, @created_at_ts, @source,
    @reposts_count, @comments_count, @attitudes_count, @pic_ids, @pic_num,
    @region_name, @isLongText, @local_images, @retweeted_status, @raw_json)
`);

function fetchPage(page) {
  return new Promise((resolve, reject) => {
    const url = `https://weibo.com/ajax/statuses/mymblog?uid=${UID}&page=${page}&feature=0`;
    https.get(url, {
      headers: {
        'Cookie': COOKIE,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
        'Referer': `https://weibo.com/u/${UID}`,
        'X-Requested-With': 'XMLHttpRequest',
        'x-xsrf-token': 'XRnkRCpGpW5HcP7l8VrwUuV0',
      },
      timeout: 30000,
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch(e) { reject(new Error('JSON parse error: ' + data.substring(0, 200))); }
      });
    }).on('error', reject);
  });
}

function processPost(post) {
  const images = [];
  if (post.pic_infos) {
    for (const picId of post.pic_ids) {
      const info = post.pic_infos[picId];
      if (info) images.push({ pic_id: picId, url: (info.largest || info.large || info.original || {}).url || '' });
    }
  }
  let retweeted = null;
  if (post.retweeted_status) {
    const rt = post.retweeted_status;
    const rtImages = [];
    if (rt.pic_infos) {
      for (const picId of (rt.pic_ids || [])) {
        const info = rt.pic_infos[picId];
        if (info) rtImages.push({ pic_id: picId, url: (info.largest || info.large || info.original || {}).url || '' });
      }
    }
    retweeted = {
      id: rt.id, text_raw: rt.text_raw || '', text: rt.text || '',
      user: rt.user ? rt.user.screen_name : '',
      pic_ids: rt.pic_ids || [], pic_num: rt.pic_num || 0, images: rtImages,
    };
  }
  return {
    id: post.id, mid: post.mid, text_raw: post.text_raw || '', text: post.text || '',
    created_at: post.created_at || '', source: post.source || '',
    reposts_count: post.reposts_count || 0, comments_count: post.comments_count || 0,
    attitudes_count: post.attitudes_count || 0, pic_ids: post.pic_ids || [], pic_num: post.pic_num || 0,
    region_name: post.region_name || '', isLongText: post.isLongText || false,
    images, retweeted_status: retweeted,
  };
}

function insertPosts(posts) {
  const insertMany = db.transaction((items) => {
    for (const post of items) {
      const localImages = post.images.map(img => img.url);
      let retweeted = null;
      if (post.retweeted_status) {
        retweeted = { ...post.retweeted_status };
        retweeted.local_images = retweeted.images.map(img => img.url);
      }
      insert.run({
        id: post.id, mid: String(post.mid), text_raw: post.text_raw, text: post.text,
        created_at: post.created_at, created_at_ts: parseWeiboDate(post.created_at),
        source: post.source, reposts_count: post.reposts_count,
        comments_count: post.comments_count, attitudes_count: post.attitudes_count,
        pic_ids: JSON.stringify(post.pic_ids), pic_num: post.pic_num,
        region_name: post.region_name, isLongText: post.isLongText ? 1 : 0,
        local_images: JSON.stringify(localImages),
        retweeted_status: retweeted ? JSON.stringify(retweeted) : null,
        raw_json: JSON.stringify(post),
      });
    }
  });
  insertMany(posts);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function progressBar(current, total, width = 30) {
  const pct = current / total;
  const filled = Math.round(pct * width);
  const bar = '#'.repeat(filled) + '-'.repeat(width - filled);
  return `[${bar}] ${current}/${total} (${(pct * 100).toFixed(1)}%)`;
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')); }
  catch(e) { return null; }
}

function saveState(page) {
  fs.writeFileSync(STATE_FILE, JSON.stringify({ lastPage: page, updatedAt: new Date().toISOString() }));
}

function clearState() {
  try { fs.unlinkSync(STATE_FILE); } catch(e) {}
}

async function main() {
  // --reset: 清除进度，从头开始
  if (process.argv.includes('--reset')) {
    clearState();
    console.log('Progress cleared, starting from page 2.\n');
  }

  const state = loadState();
  const START_PAGE = state ? state.lastPage + 1 : 2;

  if (START_PAGE > END_PAGE) {
    console.log(`Already completed all ${END_PAGE} pages. Use --reset to start over.`);
    db.close();
    return;
  }

  const total = END_PAGE - START_PAGE + 1;
  console.log(`\n=== Weibo Batch Backup ===`);
  console.log(`Pages: ${START_PAGE} - ${END_PAGE} (${total} pages)`);
  if (state) console.log(`Resuming from page ${state.lastPage} (last saved: ${state.updatedAt})`);
  console.log(`Delay: ${DELAY_MS / 1000}s between pages`);
  console.log(`Started at: ${new Date().toLocaleString()}\n`);

  const startTime = Date.now();
  let totalPosts = 0;
  let consecutiveErrors = 0;

  for (let page = START_PAGE; page <= END_PAGE; page++) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
    const progress = progressBar(page - START_PAGE + 1, total);
    process.stdout.write(`\r${progress} | Page ${page} | ${elapsed}s | `);

    try {
      const data = await fetchPage(page);

      if (data.ok !== 1) {
        console.log(`\n  ERROR: API returned ok=${data.ok}`);
        consecutiveErrors++;
        if (consecutiveErrors >= 3) {
          console.log('\n  3 consecutive errors, stopping. Cookies may have expired.');
          break;
        }
        if (page < END_PAGE) await sleep(DELAY_MS);
        continue;
      }

      consecutiveErrors = 0;
      const posts = (data.data.list || []).map(processPost);
      totalPosts += posts.length;

      insertPosts(posts);
      saveState(page);

      process.stdout.write(`${posts.length} posts`);
    } catch (e) {
      console.log(`\n  ERROR: ${e.message}`);
      consecutiveErrors++;
      if (consecutiveErrors >= 3) {
        console.log('\n  3 consecutive errors, stopping.');
        break;
      }
    }

    if (page < END_PAGE) await sleep(DELAY_MS);
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
  const dbCount = db.prepare("SELECT COUNT(*) as c FROM posts").get().c;

  // 全部完成，清除进度文件
  if (loadState()?.lastPage >= END_PAGE) clearState();

  console.log(`\n\n=== Done ===`);
  console.log(`Time: ${elapsed}s (${Math.floor(elapsed / 60)}m ${elapsed % 60}s)`);
  console.log(`Posts fetched: ${totalPosts}`);
  console.log(`Posts in DB: ${dbCount}`);
  console.log(`Finished at: ${new Date().toLocaleString()}\n`);

  db.close();
}

main().catch(e => { console.error(e); db.close(); process.exit(1); });
