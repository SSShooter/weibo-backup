const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const db = new Database('weibo_backup.db');
const posts = JSON.parse(fs.readFileSync('weibo_page1.json', 'utf-8'));

// Parse Weibo date "Tue May 26 15:21:42 +0800 2026" -> unix timestamp
function parseWeiboDate(dateStr) {
  if (!dateStr) return 0;
  const m = dateStr.match(/\w+ (\w+) (\d+) (\d+):(\d+):(\d+) [+-]\d{4} (\d+)/);
  if (!m) return 0;
  const months = { Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11 };
  return Math.floor(new Date(parseInt(m[6]), months[m[1]], parseInt(m[2]), parseInt(m[3]), parseInt(m[4]), parseInt(m[5])).getTime() / 1000);
}

// Create table
db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY,
    mid TEXT,
    text_raw TEXT,
    text TEXT,
    created_at TEXT,
    created_at_ts INTEGER DEFAULT 0,
    source TEXT,
    reposts_count INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    attitudes_count INTEGER DEFAULT 0,
    pic_ids TEXT,
    pic_num INTEGER DEFAULT 0,
    region_name TEXT,
    isLongText INTEGER DEFAULT 0,
    local_images TEXT,
    retweeted_status TEXT,
    raw_json TEXT
  )
`);

// Add columns if upgrading from old schema
try { db.exec("ALTER TABLE posts ADD COLUMN created_at_ts INTEGER DEFAULT 0"); } catch(e) {}
try { db.exec("ALTER TABLE posts ADD COLUMN retweeted_status TEXT"); } catch(e) {}

const insert = db.prepare(`
  INSERT OR REPLACE INTO posts (id, mid, text_raw, text, created_at, created_at_ts, source,
    reposts_count, comments_count, attitudes_count, pic_ids, pic_num,
    region_name, isLongText, local_images, retweeted_status, raw_json)
  VALUES (@id, @mid, @text_raw, @text, @created_at, @created_at_ts, @source,
    @reposts_count, @comments_count, @attitudes_count, @pic_ids, @pic_num,
    @region_name, @isLongText, @local_images, @retweeted_status, @raw_json)
`);

async function main() {
  const insertMany = db.transaction((items) => {
    for (const post of items) {
      const localImages = post.images.map(img => img.url);
      let retweeted = null;
      if (post.retweeted_status) {
        retweeted = { ...post.retweeted_status };
        retweeted.local_images = retweeted.images.map(img => img.url);
      }
      insert.run({
        id: post.id,
        mid: String(post.mid),
        text_raw: post.text_raw,
        text: post.text,
        created_at: post.created_at,
        created_at_ts: parseWeiboDate(post.created_at),
        source: post.source,
        reposts_count: post.reposts_count,
        comments_count: post.comments_count,
        attitudes_count: post.attitudes_count,
        pic_ids: JSON.stringify(post.pic_ids),
        pic_num: post.pic_num,
        region_name: post.region_name,
        isLongText: post.isLongText ? 1 : 0,
        local_images: JSON.stringify(localImages),
        retweeted_status: retweeted ? JSON.stringify(retweeted) : null,
        raw_json: JSON.stringify(post),
      });
    }
  });

  insertMany(posts);
  console.log(`Inserted ${posts.length} posts into database`);

  const count = db.prepare("SELECT COUNT(*) as c FROM posts").get();
  console.log(`Total posts in DB: ${count.c}`);

  db.close();
}

main().catch(e => { console.error(e); db.close(); process.exit(1); });
