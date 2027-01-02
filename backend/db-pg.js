const { Pool, types } = require('pg');
const bcrypt = require('bcryptjs');

types.setTypeParser(20, Number); // COUNT(*) arrives as a number, as it did with SQLite

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Add your Supabase "Session pooler" connection string.');
  process.exit(1);
}
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const pool = new Pool({ connectionString: url, max: 5, ssl: local ? false : { rejectUnauthorized: false } });
pool.on('error', err => console.error('Database connection error:', err.message));

// Postgres lowercases unquoted names and uses $1 instead of ?.
// Quote camelCase names (walletBalance, userId...) and number the placeholders, skipping 'strings'.
function convert(sql) {
  let n = 0;
  return sql.split(/('(?:[^']|'')*')/).map((part, i) => i % 2 ? part
    : part.replace(/\b[a-z]+[A-Z]\w*\b/g, '"$&"').replace(/\?/g, () => `$${++n}`)).join('');
}

const tables = {
  users: 'id SERIAL PRIMARY KEY, phone TEXT UNIQUE, password TEXT, name TEXT, email TEXT, walletBalance INTEGER DEFAULT 0, createdAt TEXT',
  contests: 'id TEXT PRIMARY KEY, title TEXT, description TEXT, entryFee INTEGER, totalTickets INTEGER, ticketsSold INTEGER DEFAULT 0, image TEXT, date TEXT, status TEXT, maxPerUser INTEGER DEFAULT 2',
  tickets: 'id TEXT PRIMARY KEY, userId INTEGER REFERENCES users(id), contestId TEXT REFERENCES contests(id), purchasedAt TEXT',
  transactions: 'id TEXT PRIMARY KEY, userId INTEGER REFERENCES users(id), amount INTEGER, type TEXT, description TEXT, date TEXT',
  comments: 'id TEXT PRIMARY KEY, userId INTEGER REFERENCES users(id), message TEXT, date TEXT',
  connections: "id SERIAL PRIMARY KEY, user_id_1 INTEGER REFERENCES users(id), user_id_2 INTEGER REFERENCES users(id), status TEXT DEFAULT 'pending', created_at TEXT, UNIQUE(user_id_1, user_id_2)",
  messages: 'id SERIAL PRIMARY KEY, sender_id INTEGER REFERENCES users(id), receiver_id INTEGER REFERENCES users(id), message TEXT, read_status INTEGER DEFAULT 0, created_at TEXT',
  quizzes: 'id SERIAL PRIMARY KEY, title TEXT, subject TEXT, questions TEXT, created_at TEXT',
  quiz_scores: 'id SERIAL PRIMARY KEY, quiz_id INTEGER, userId INTEGER REFERENCES users(id), score INTEGER, total INTEGER, created_at TEXT, UNIQUE(quiz_id, userId)',
  news: 'id SERIAL PRIMARY KEY, title TEXT, body TEXT, link TEXT, created_at TEXT',
};

async function init() {
  for (const [name, columns] of Object.entries(tables)) {
    await pool.query(convert(`CREATE TABLE IF NOT EXISTS ${name} (${columns})`));
    // Blocks Supabase's public API from reading these tables. This server is the owner, so it is unaffected.
    await pool.query(`ALTER TABLE ${name} ENABLE ROW LEVEL SECURITY`);
  }

  // Adds the column to a contests table created earlier; existing contests get the default of 2
  await pool.query(convert('ALTER TABLE contests ADD COLUMN IF NOT EXISTS maxPerUser INTEGER DEFAULT 2'));

  const phone = process.env.ADMIN_PHONE || '8468056356';
  const admin = await pool.query('SELECT id FROM users WHERE phone = $1', [phone]);
  if (!admin.rowCount) {
    if (!process.env.ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD not set: admin account was not created.');
    else await pool.query(convert('INSERT INTO users (phone, password, name, email, walletBalance, createdAt) VALUES (?, ?, ?, ?, ?, ?)'),
      [phone, bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10), 'Super Admin', 'admin@contestpub.com', 100000, new Date().toISOString()]);
  }

  const { rows } = await pool.query('SELECT COUNT(*) AS count FROM contests');
  if (rows[0].count === 0) {
    const img = id => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&q=80`;
    const seed = [
      ['contest-pubg-live-101', 'Championship PUBG Mobile Tournament', 'Join the ultimate fight for survival! Battle royale mode. Winner gets 5,000 credits.', 150, 10000, 8945, img('1542751371-adc38448a05e'), 'Live Now', 'live'],
      ['contest-bgmi-live-102', 'BGMI Clash of Titans', 'Exclusive 4v4 TDM action. Fast-paced, high adrenaline gameplay with top tier players.', 200, 10000, 4230, img('1538481199705-c710c4e965fc'), 'Live Now', 'live'],
      ['contest-valorant-up-201', 'Valorant Regional Finals', '5v5 tactical shooter. Agents locked and loaded. Prize pool of 50,000 credits.', 300, 10000, 0, img('1511512578047-dfb367046420'), '2026-06-25T14:00:00.000Z', 'upcoming'],
    ];
    for (const row of seed)
      await pool.query(convert('INSERT INTO contests (id, title, description, entryFee, totalTickets, ticketsSold, image, date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING'), row);
  }
  console.log('Connected to Postgres database');
}

const ready = init().catch(err => {
  console.error('Database setup failed:', err.message);
  process.exit(1);
});

const query = async (sql, params = []) => {
  await ready;
  return pool.query(convert(sql), params);
};

const runQuery = async (sql, params) => {
  const returnsId = /^\s*INSERT INTO (users|connections|messages)\b/i.test(sql);
  const res = await query(returnsId ? `${sql} RETURNING id` : sql, params);
  return { id: res.rows[0]?.id, changes: res.rowCount };
};
const getQuery = async (sql, params) => (await query(sql, params)).rows[0];
const allQuery = async (sql, params) => (await query(sql, params)).rows;

// Runs every query in `work` on one connection: all of them are saved, or none
async function transaction(work) {
  await ready;
  const client = await pool.connect();
  const run = async (sql, params) => {
    const res = await client.query(convert(sql), params);
    return { changes: res.rowCount, rows: res.rows };
  };
  try {
    await client.query('BEGIN');
    const result = await work(run);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { runQuery, getQuery, allQuery, transaction };
