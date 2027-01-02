const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Only ever runs against a local, empty test database, never the live one
const db = process.env.TEST_DATABASE_URL;
if (!db || !/@(localhost|127\.0\.0\.1)[:/]/.test(db)) throw new Error('Set TEST_DATABASE_URL to a local test database');

const MAIL_FILE = path.join(os.tmpdir(), 'contestpub-mail.json');
const base = 'http://localhost:5123/api';
let server, admin, user;
const code = () => JSON.parse(fs.readFileSync(MAIL_FILE)).textContent.match(/\d{6}/)[0];

async function call(route, { token, body, method = body ? 'POST' : 'GET' } = {}) {
  const res = await fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

before(async () => {
  server = spawn('node', ['-r', './test/mock-mail.cjs', 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: db, PORT: '5123', JWT_SECRET: 'test', ADMIN_PASSWORD: 'AdminPass1', BREVO_API_KEY: 'x', SENDER_EMAIL: 'a@b.co', MAIL_FILE },
  });
  for (let i = 0; i < 50; i++) {
    try { await call('/news'); return; } catch { await new Promise(r => setTimeout(r, 200)); }
  }
  throw new Error('Server did not start');
});
after(() => server.kill());

test('signup needs the emailed code', async () => {
  const account = { phone: '9000000001', password: 'pass123', name: 'One', email: 'one@example.com' };
  await call('/auth/send-otp', { body: account });
  assert.strictEqual((await call('/auth/register', { body: { ...account, otp: '000000' } })).status, 400);
  const ok = await call('/auth/register', { body: { ...account, otp: code() } });
  assert.strictEqual(ok.status, 200);
  user = ok.data.token;
});

test('password can be reset by email', async () => {
  await call('/auth/forgot', { body: { email: 'one@example.com' } });
  const reset = await call('/auth/reset', { body: { email: 'one@example.com', otp: code(), password: 'newpass1' } });
  assert.strictEqual(reset.status, 200);
  assert.strictEqual((await call('/auth/login', { body: { phone: '9000000001', password: 'newpass1' } })).status, 200);
});

test('only the admin can publish news', async () => {
  admin = (await call('/auth/login', { body: { phone: '8468056356', password: 'AdminPass1' } })).data.token;
  const news = { title: 't', body: 'b' };
  assert.strictEqual((await call('/news', { token: user, body: news })).status, 403);
  assert.strictEqual((await call('/news', { token: admin, body: news })).status, 200);
});

test('tickets cannot cost more than the wallet holds', async () => {
  const buy = quantity => call('/contests/buy', { token: user, body: { contestId: 'contest-pubg-live-101', quantity } });
  assert.strictEqual((await buy(-1)).status, 400);
  assert.strictEqual((await buy(100)).status, 400);
  assert.strictEqual((await buy(1)).status, 200);
});

test('quiz shows answers and counts only the first attempt', async () => {
  await call('/quizzes', { token: admin, body: { title: 'Q', subject: 'S', questions: [{ question: '2+2?', options: [], answer: '4' }] } });
  const { data: quizzes } = await call('/quizzes', { token: user });
  assert.strictEqual(quizzes[0].questions[0].answer, undefined);
  const submit = a => call(`/quizzes/${quizzes[0].id}/submit`, { token: user, body: { answers: [a] } });
  assert.strictEqual((await submit('5')).data.review[0].answer, '4');
  await submit('4');
  assert.strictEqual((await call('/leaderboard', { token: user })).data[0].points, 0);
});

test('disconnect uses the connection id', async () => {
  await call('/connections/request', { token: user, body: { toUserId: 1 } });
  const me = (await call('/users/discover', { token: user })).data.find(u => u.id === 1);
  assert.ok(me.connectionId);
  assert.strictEqual((await call(`/connections/${me.connectionId}`, { token: user, method: 'DELETE' })).status, 200);
});

test('a failed purchase leaves wallet and seats unchanged', async () => {
  const { Client } = require('pg');
  const client = new Client({ connectionString: db });
  await client.connect();
  const state = async () => [(await call('/user', { token: user })).data.user.walletBalance,
    (await call('/contests')).data.find(c => c.id === 'contest-pubg-live-101').ticketsSold];
  const before = await state();
  // Make saving the ticket fail after the money has been taken
  await client.query('ALTER TABLE tickets ADD CONSTRAINT block_tickets CHECK (false) NOT VALID');
  try {
    const res = await call('/contests/buy', { token: user, body: { contestId: 'contest-pubg-live-101', quantity: 1 } });
    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(await state(), before);
  } finally {
    await client.query('ALTER TABLE tickets DROP CONSTRAINT block_tickets');
    await client.end();
  }
});

test('parallel purchases cannot overspend', async () => {
  const wallet = async () => (await call('/user', { token: user })).data.user.walletBalance;
  await call('/contests/contest-pubg-live-101', { token: admin, method: 'PUT', body: { ...(await call('/contests')).data.find(c => c.id === 'contest-pubg-live-101'), maxPerUser: 100 } });
  const start = await wallet();
  const results = await Promise.all(Array.from({ length: 10 }, () =>
    call('/contests/buy', { token: user, body: { contestId: 'contest-pubg-live-101', quantity: 2 } })));
  const bought = results.filter(r => r.status === 200).length;
  assert.strictEqual(bought, Math.floor(start / 300));
  assert.strictEqual(await wallet(), start - bought * 300);
});

test('a user cannot pass the ticket limit, even with parallel requests', async () => {
  const buy = () => call('/contests/buy', { token: user, body: { contestId: 'contest-bgmi-live-102', quantity: 1 } });
  await call('/wallet/topup', { token: user, body: { amount: 500 } });
  await call('/wallet/topup', { token: user, body: { amount: 500 } });
  const results = await Promise.all([buy(), buy(), buy(), buy()]);
  assert.strictEqual(results.filter(r => r.status === 200).length, 2);
});
