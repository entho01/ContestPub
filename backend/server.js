require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { getQuery, runQuery, allQuery, transaction } = require('./db-pg');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_PHONE = process.env.ADMIN_PHONE || '8468056356';

if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not set in environment variables. Set it in your .env file (local) or host dashboard (production).');
  process.exit(1);
}

// Middleware to verify JWT token
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'No token provided' });
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // { id, phone, isAdmin }
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// Middleware for Admin only
function requireAdmin(req, res, next) {
  if (!req.user || !req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// ---------------------------------------------------------
// AUTHENTICATION ROUTES
// ---------------------------------------------------------

// Email codes for signup, kept in memory (a restart only means asking for a new code)
const otps = new Map(); // email -> { code, phone, expires, sentAt, tries }
let sentDay = '', sentToday = 0;
const cleanEmail = v => String(v || '').trim().toLowerCase();

app.post('/api/auth/send-otp', async (req, res) => {
  const email = cleanEmail(req.body.email);
  const phone = String(req.body.phone || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone) return res.status(400).json({ error: 'Enter your phone number and a valid email' });
  const { BREVO_API_KEY, SENDER_EMAIL } = process.env;
  if (!BREVO_API_KEY || !SENDER_EMAIL) return res.status(500).json({ error: 'Email is not set up yet' });

  const last = otps.get(email);
  if (last && Date.now() - last.sentAt < 60000) return res.status(429).json({ error: 'Please wait a minute before asking for another code' });
  const today = new Date().toISOString().slice(0, 10);
  if (today !== sentDay) { sentDay = today; sentToday = 0; }
  if (sentToday >= 250) return res.status(429).json({ error: 'Signup emails are used up for today. Try tomorrow.' });

  try {
    if (await getQuery('SELECT id FROM users WHERE phone = ? OR LOWER(email) = ?', [phone, email])) {
      return res.status(400).json({ error: 'That phone number or email is already registered' });
    }
    const code = String(crypto.randomInt(100000, 1000000));
    otps.set(email, { code, phone, expires: Date.now() + 10 * 60000, sentAt: Date.now(), tries: 0 });
    sentToday++;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': BREVO_API_KEY },
      body: JSON.stringify({
        sender: { name: 'ContestPub', email: SENDER_EMAIL },
        to: [{ email }],
        subject: 'Your ContestPub verification code',
        textContent: `Your ContestPub code is ${code}. It is valid for 10 minutes.`
      })
    });
    if (!mail.ok) {
      console.error('Brevo error:', mail.status, await mail.text());
      otps.delete(email);
      return res.status(502).json({ error: 'Could not send the email. Try again later.' });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('OTP error:', err.message);
    otps.delete(email);
    res.status(500).json({ error: 'Could not send the code' });
  }
});

const resets = new Map(); // email -> { code, userId, expires, sentAt, tries }

app.post('/api/auth/forgot', async (req, res) => {
  const email = cleanEmail(req.body.email);
  const { BREVO_API_KEY, SENDER_EMAIL } = process.env;
  if (!BREVO_API_KEY || !SENDER_EMAIL) return res.status(500).json({ error: 'Email is not set up yet' });
  const today = new Date().toISOString().slice(0, 10);
  if (today !== sentDay) { sentDay = today; sentToday = 0; }
  // The reply is the same whether or not the account exists
  const done = () => res.json({ success: true });
  try {
    const user = await getQuery('SELECT id, phone FROM users WHERE LOWER(email) = ?', [email]);
    const last = resets.get(email);
    // The admin password is never reset by email
    if (!user || user.phone === ADMIN_PHONE || sentToday >= 250 || (last && Date.now() - last.sentAt < 60000)) return done();
    const code = String(crypto.randomInt(100000, 1000000));
    resets.set(email, { code, userId: user.id, phone: user.phone, expires: Date.now() + 10 * 60000, sentAt: Date.now(), tries: 0 });
    sentToday++;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': BREVO_API_KEY },
      body: JSON.stringify({
        sender: { name: 'ContestPub', email: SENDER_EMAIL },
        to: [{ email }],
        subject: 'Reset your ContestPub password',
        textContent: `Your password reset code is ${code}. It is valid for 10 minutes. Your login phone number is ${user.phone}.`
      })
    });
    if (!mail.ok) console.error('Brevo error:', mail.status, await mail.text());
    done();
  } catch (err) {
    console.error('Reset error:', err.message);
    res.status(500).json({ error: 'Could not send the code' });
  }
});

app.post('/api/auth/reset', async (req, res) => {
  const email = cleanEmail(req.body.email);
  const password = String(req.body.password || '');
  if (password.length < 6) return res.status(400).json({ error: 'Password needs at least 6 characters' });
  const entry = resets.get(email);
  if (!entry || entry.expires < Date.now() || entry.tries >= 5) return res.status(400).json({ error: 'Code expired. Ask for a new one.' });
  if (String(req.body.otp || '').trim() !== entry.code) {
    entry.tries++;
    return res.status(400).json({ error: 'Wrong code' });
  }
  resets.delete(email);
  try {
    await runQuery('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(password, 10), entry.userId]);
    loginFails.delete(entry.phone);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  const { phone, password, name, otp } = req.body;
  const email = cleanEmail(req.body.email);
  if (!phone || !password || !name || !email) return res.status(400).json({ error: 'Phone, password, name, and email are required' });

  const entry = otps.get(email);
  if (!entry || entry.expires < Date.now() || entry.phone !== String(phone) || entry.tries >= 5) {
    return res.status(400).json({ error: 'Code expired. Ask for a new one.' });
  }
  if (String(otp || '').trim() !== entry.code) {
    entry.tries++;
    return res.status(400).json({ error: 'Wrong code' });
  }
  otps.delete(email); // each code works once

  try {
    const existing = await getQuery('SELECT * FROM users WHERE phone = ?', [phone]);
    if (existing) return res.status(400).json({ error: 'Phone number already registered' });
    if (await getQuery('SELECT id FROM users WHERE LOWER(email) = ?', [email])) return res.status(400).json({ error: 'Email already registered' });

    const hash = await bcrypt.hash(password, 10);
    // Give 1000 free credits on signup
    const result = await runQuery(
      `INSERT INTO users (phone, password, name, email, walletBalance, createdAt) VALUES (?, ?, ?, ?, ?, ?)`,
      [phone, hash, name, email, 1000, new Date().toISOString()]
    );
    
    // Add transaction record for free credits
    await runQuery(
      `INSERT INTO transactions (id, userId, amount, type, description, date) VALUES (?, ?, ?, ?, ?, ?)`,
      [`tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, result.id, 1000, 'credit', 'Signup Bonus', new Date().toISOString()]
    );

    const token = jwt.sign({ id: result.id, phone, isAdmin: phone === ADMIN_PHONE }, JWT_SECRET, { expiresIn: '7d' });
    const user = await getQuery('SELECT id, phone, name, email, walletBalance FROM users WHERE id = ?', [result.id]);
    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

const loginFails = new Map(); // phone -> times of wrong passwords

app.post('/api/auth/login', async (req, res) => {
  const { phone, password } = req.body;
  const fails = (loginFails.get(String(phone)) || []).filter(t => Date.now() - t < 15 * 60000);
  if (fails.length >= 10) return res.status(429).json({ error: 'Too many wrong attempts. Try again in 15 minutes.' });
  try {
    const user = await getQuery('SELECT * FROM users WHERE phone = ?', [phone]);
    if (!user) return res.status(400).json({ error: 'User not found' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      loginFails.set(String(phone), [...fails, Date.now()]);
      return res.status(400).json({ error: 'Invalid password' });
    }
    loginFails.delete(String(phone));

    const token = jwt.sign({ id: user.id, phone: user.phone, isAdmin: user.phone === ADMIN_PHONE }, JWT_SECRET, { expiresIn: '7d' });
    delete user.password; // don't send password hash to client
    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  try {
    const user = await getQuery('SELECT * FROM users WHERE id = ?', [req.user.id]);
    const isMatch = await bcrypt.compare(oldPassword, user.password);
    if (!isMatch) return res.status(400).json({ error: 'Incorrect old password' });

    const hash = await bcrypt.hash(newPassword, 10);
    await runQuery('UPDATE users SET password = ? WHERE id = ?', [hash, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// ---------------------------------------------------------
// USER ROUTES
// ---------------------------------------------------------
app.get('/api/user', requireAuth, async (req, res) => {
  try {
    const user = await getQuery('SELECT id, phone, name, email, walletBalance, createdAt FROM users WHERE id = ?', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    
    const rawTickets = await allQuery('SELECT * FROM tickets WHERE userId = ?', [req.user.id]);
    const contests = await allQuery('SELECT * FROM contests');
    
    // Group individual ticket rows into bundled purchases for the frontend
    const groupedTickets = {};
    for (let t of rawTickets) {
      if (!groupedTickets[t.contestId]) {
        groupedTickets[t.contestId] = {
          id: `grp-${t.contestId}`,
          contestId: t.contestId,
          purchaseDate: t.purchasedAt,
          quantity: 0,
          ticketNumbers: [],
          contest: contests.find(c => c.id === t.contestId) || null
        };
      }
      groupedTickets[t.contestId].quantity += 1;
      groupedTickets[t.contestId].ticketNumbers.push(t.id);
    }
    const tickets = Object.values(groupedTickets);

    const transactions = await allQuery('SELECT * FROM transactions WHERE userId = ? ORDER BY date DESC', [req.user.id]);
    
    res.json({ user, tickets, transactions });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.put('/api/user/update', requireAuth, async (req, res) => {
  const { name } = req.body; // email was verified at signup, so it cannot be changed here
  if (!name) return res.status(400).json({ error: 'Name is required' });
  try {
    await runQuery('UPDATE users SET name = ? WHERE id = ?', [name, req.user.id]);
    const user = await getQuery('SELECT id, phone, name, email, walletBalance FROM users WHERE id = ?', [req.user.id]);
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/wallet/topup', requireAuth, async (req, res) => {
  const amount = Number(req.body.amount);
  // Players: up to 500 at a time, and only while the balance stays within 2000. Admin is not limited.
  const maxTopup = req.user.isAdmin ? 1000000 : 500;
  const maxBalance = req.user.isAdmin ? 2000000000 : 2000;
  if (!Number.isInteger(amount) || amount <= 0 || amount > maxTopup) return res.status(400).json({ error: `Enter a whole amount from 1 to ${maxTopup}` });

  try {
    const added = await runQuery('UPDATE users SET walletBalance = walletBalance + ? WHERE id = ? AND walletBalance + ? <= ?', [amount, req.user.id, amount, maxBalance]);
    if (!added.changes) return res.status(400).json({ error: `Wallet balance cannot go above ${maxBalance}` });
    await runQuery(
      `INSERT INTO transactions (id, userId, amount, type, description, date) VALUES (?, ?, ?, ?, ?, ?)`,
      [`tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, req.user.id, amount, 'credit', 'Wallet Top-up', new Date().toISOString()]
    );
    const user = await getQuery('SELECT id, phone, name, email, walletBalance FROM users WHERE id = ?', [req.user.id]);
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// ---------------------------------------------------------
// CONTEST ROUTES
// ---------------------------------------------------------
app.get('/api/contests', async (req, res) => {
  try {
    const contests = await allQuery('SELECT * FROM contests');
    // For each contest, if requested by admin, attach enrolled users
    if (req.headers.authorization) {
      const token = req.headers.authorization.split(' ')[1];
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded.isAdmin) {
          for (let c of contests) {
            const tickets = await allQuery(`
              SELECT t.id as ticketId, u.phone, u.name 
              FROM tickets t JOIN users u ON t.userId = u.id 
              WHERE t.contestId = ?`, [c.id]);
            // Group by phone for admin view
            const userMap = {};
            tickets.forEach(t => {
              if (!userMap[t.phone]) {
                userMap[t.phone] = { phone: t.phone, name: t.name, count: 0, tickets: [] };
              }
              userMap[t.phone].count++;
              userMap[t.phone].tickets.push(t.ticketId);
            });
            c.enrolledUsers = Object.values(userMap);
          }
        }
      } catch(e) {}
    }
    res.json(contests);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Tickets one user may hold in a contest: 1 to 100, 2 if not given
const ticketLimit = v => {
  const n = Number(v || 2);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : 2;
};

app.post('/api/contests', requireAuth, requireAdmin, async (req, res) => {
  const c = req.body;
  c.id = `contest-${Date.now()}`;
  c.ticketsSold = 0;
  c.maxPerUser = ticketLimit(c.maxPerUser);
  if (!c.image) c.image = 'https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&q=80';
  
  try {
    await runQuery(
      `INSERT INTO contests (id, title, description, entryFee, totalTickets, ticketsSold, image, date, status, maxPerUser) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.id, c.title, c.description, c.entryFee, c.totalTickets, c.ticketsSold, c.image, c.date, c.status, c.maxPerUser]
    );
    res.json({ success: true, contest: c });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.put('/api/contests/:id', requireAuth, requireAdmin, async (req, res) => {
  const c = req.body;
  try {
    await runQuery(
      `UPDATE contests SET title=?, description=?, entryFee=?, totalTickets=?, date=?, status=?, maxPerUser=? WHERE id=?`,
      [c.title, c.description, c.entryFee, c.totalTickets, c.date, c.status, ticketLimit(c.maxPerUser), req.params.id]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.delete('/api/contests/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    await runQuery('DELETE FROM tickets WHERE contestId = ?', [req.params.id]);
    await runQuery('DELETE FROM contests WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/contests/buy', requireAuth, async (req, res) => {
  const { contestId } = req.body;
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return res.status(400).json({ error: 'Buy 1 to 100 tickets at a time' });

  try {
    const contest = await getQuery('SELECT * FROM contests WHERE id = ?', [contestId]);
    if (!contest) return res.status(404).json({ error: 'Contest not found' });
    if (contest.status !== 'live') return res.status(400).json({ error: 'Contest is not live' });
    const totalCost = contest.entryFee * quantity;

    // One transaction: if any step fails, no seats are taken and no money moves.
    // Each check is part of its update, so parallel requests cannot pass twice.
    const now = new Date().toISOString();
    await transaction(async run => {
      const fail = message => { throw Object.assign(new Error(message), { userMessage: message }); };

      const seats = await run("UPDATE contests SET ticketsSold = ticketsSold + ? WHERE id = ? AND status = 'live' AND ticketsSold + ? <= totalTickets", [quantity, contestId, quantity]);
      if (!seats.changes) fail('Not enough tickets left');
      const owned = Number((await run('SELECT COUNT(*) AS count FROM tickets WHERE userId = ? AND contestId = ?', [req.user.id, contestId])).rows[0].count);
      const limit = ticketLimit(contest.maxPerUser);
      if (owned + quantity > limit) fail(`Limit is ${limit} tickets per user. You already have ${owned}.`);
      const paid = await run('UPDATE users SET walletBalance = walletBalance - ? WHERE id = ? AND walletBalance >= ?', [totalCost, req.user.id, totalCost]);
      if (!paid.changes) fail('Insufficient wallet balance');

      await run('INSERT INTO transactions (id, userId, amount, type, description, date) VALUES (?, ?, ?, ?, ?, ?)',
        [`tx-${crypto.randomUUID()}`, req.user.id, totalCost, 'debit', `Bought ${quantity} tickets for ${contest.title}`, now]);
      for (let i = 0; i < quantity; i++) {
        await run('INSERT INTO tickets (id, userId, contestId, purchasedAt) VALUES (?, ?, ?, ?)',
          [`TKT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, req.user.id, contestId, now]);
      }
    });

    res.json({ success: true });
  } catch (err) {
    if (err.userMessage) return res.status(400).json({ error: err.userMessage });
    console.error('Buy error:', err.message);
    res.status(500).json({ error: 'Database error' });
  }
});

// ---------------------------------------------------------
// ADMIN ROUTES
// ---------------------------------------------------------
app.delete('/api/admin/remove-user', requireAuth, requireAdmin, async (req, res) => {
  const { contestId, phone } = req.body;
  try {
    const user = await getQuery('SELECT * FROM users WHERE phone = ?', [phone]);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const contest = await getQuery('SELECT * FROM contests WHERE id = ?', [contestId]);
    
    // Find tickets
    const tickets = await allQuery('SELECT * FROM tickets WHERE userId = ? AND contestId = ?', [user.id, contestId]);
    if (tickets.length === 0) return res.status(400).json({ error: 'User has no tickets for this contest' });

    const refundAmount = tickets.length * contest.entryFee;
    
    // Refund
    await runQuery('UPDATE users SET walletBalance = walletBalance + ? WHERE id = ?', [refundAmount, user.id]);
    await runQuery(
      `INSERT INTO transactions (id, userId, amount, type, description, date) VALUES (?, ?, ?, ?, ?, ?)`,
      [`tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, user.id, refundAmount, 'credit', `Refund for removal from ${contest.title}`, new Date().toISOString()]
    );

    // Delete tickets & update count
    await runQuery('DELETE FROM tickets WHERE userId = ? AND contestId = ?', [user.id, contestId]);
    await runQuery('UPDATE contests SET ticketsSold = ticketsSold - ? WHERE id = ?', [tickets.length, contestId]);

    res.json({ success: true, refunded: refundAmount });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/admin/draw-winner', requireAuth, requireAdmin, async (req, res) => {
  const { contestId } = req.body;
  try {
    const contest = await getQuery('SELECT * FROM contests WHERE id = ?', [contestId]);
    if (contest.status !== 'live') return res.status(400).json({ error: 'Contest must be live to draw a winner' });

    const tickets = await allQuery('SELECT * FROM tickets WHERE contestId = ?', [contestId]);
    if (tickets.length === 0) return res.status(400).json({ error: 'No tickets sold for this contest' });

    const winningTicket = tickets[Math.floor(Math.random() * tickets.length)];
    const winnerUser = await getQuery('SELECT * FROM users WHERE id = ?', [winningTicket.userId]);

    await runQuery('UPDATE contests SET status = ? WHERE id = ?', ['completed', contestId]);
    
    // Credit winner 5000 as prize
    await runQuery('UPDATE users SET walletBalance = walletBalance + 5000 WHERE id = ?', [winnerUser.id]);
    await runQuery(
      `INSERT INTO transactions (id, userId, amount, type, description, date) VALUES (?, ?, ?, ?, ?, ?)`,
      [`tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, winnerUser.id, 5000, 'credit', `Winner Prize for ${contest.title}`, new Date().toISOString()]
    );

    res.json({ winner: { name: winnerUser.name, phone: winnerUser.phone, ticketId: winningTicket.id } });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/admin/users', requireAuth, async (req, res) => {
  // If not admin, we only send names (as requested by user)
  // If admin, we send full details
  try {
    const users = await allQuery('SELECT id, phone, name, email, walletBalance, createdAt FROM users');
    
    if (!req.user.isAdmin) {
      // Normal users only see names and masked info
      const publicUsers = users.map(u => ({ id: u.id, name: u.name, joinedAt: u.createdAt }));
      return res.json(publicUsers);
    }
    
    // Admin sees everything
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// ---------------------------------------------------------
// COMMENTS ROUTES
// ---------------------------------------------------------
app.get('/api/comments', async (req, res) => {
  try {
    const comments = await allQuery(`
      SELECT c.id, c.message, c.date, u.name as userName, u.phone, c.userId 
      FROM comments c 
      JOIN users u ON c.userId = u.id 
      ORDER BY c.date DESC
    `);
    // Phone numbers stay on the server
    res.json(comments.map(({ phone, ...c }) => ({ ...c, isAdmin: phone === ADMIN_PHONE })));
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/comments', requireAuth, async (req, res) => {
  const { message } = req.body;
  if (!message || message.trim() === '') return res.status(400).json({ error: 'Message cannot be empty' });

  try {
    const id = `cmt-${Date.now()}`;
    await runQuery(
      `INSERT INTO comments (id, userId, message, date) VALUES (?, ?, ?, ?)`,
      [id, req.user.id, message, new Date().toISOString()]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.delete('/api/comments/:id', requireAuth, async (req, res) => {
  try {
    const comment = await getQuery('SELECT * FROM comments WHERE id = ?', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    
    // Only the author or an admin can delete a comment
    if (comment.userId !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Not authorized to delete this comment' });
    }

    await runQuery('DELETE FROM comments WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// ---------------------------------------------------------
// PRIVATE MESSAGING ROUTES
// ---------------------------------------------------------

// Get all users (for discovery/connect page)
app.get('/api/users/discover', requireAuth, async (req, res) => {
  try {
    const allUsers = await allQuery('SELECT id, name, createdAt FROM users WHERE id != ?', [req.user.id]);
    
    const connections = await allQuery(`
      SELECT 
        id,
        CASE 
          WHEN user_id_1 = ? THEN user_id_2 
          ELSE user_id_1 
        END as connected_user_id,
        status
      FROM connections
      WHERE user_id_1 = ? OR user_id_2 = ?
    `, [req.user.id, req.user.id, req.user.id]);
    
    const connectionMap = {};
    connections.forEach(c => {
      connectionMap[c.connected_user_id] = c;
    });
    
    const usersWithStatus = allUsers.map(u => ({
      ...u,
      connectionStatus: connectionMap[u.id]?.status || 'none',
      connectionId: connectionMap[u.id]?.id
    }));
    
    res.json(usersWithStatus);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Send a connection request
app.post('/api/connections/request', requireAuth, async (req, res) => {
  const { toUserId } = req.body;
  const fromUserId = req.user.id;
  
  if (fromUserId === toUserId) {
    return res.status(400).json({ error: 'Cannot connect with yourself' });
  }
  
  try {
    const existing = await getQuery(`
      SELECT * FROM connections 
      WHERE (user_id_1 = ? AND user_id_2 = ?) 
         OR (user_id_1 = ? AND user_id_2 = ?)
    `, [fromUserId, toUserId, toUserId, fromUserId]);
    
    if (existing) {
      if (existing.status === 'connected') {
        return res.status(400).json({ error: 'Already connected' });
      } else {
        return res.status(400).json({ error: 'Connection request already pending' });
      }
    }
    
    const result = await runQuery(`
      INSERT INTO connections (user_id_1, user_id_2, status, created_at)
      VALUES (?, ?, 'pending', ?)
    `, [fromUserId, toUserId, new Date().toISOString()]);
    
    res.json({ success: true, connectionId: result.id });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Accept a connection request
app.put('/api/connections/:connectionId/accept', requireAuth, async (req, res) => {
  const { connectionId } = req.params;
  
  try {
    const connection = await getQuery('SELECT * FROM connections WHERE id = ?', [connectionId]);
    
    if (!connection) {
      return res.status(404).json({ error: 'Connection not found' });
    }
    
    if (connection.user_id_2 !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to accept this connection' });
    }
    
    if (connection.status === 'connected') {
      return res.status(400).json({ error: 'Already connected' });
    }
    
    await runQuery('UPDATE connections SET status = ? WHERE id = ?', ['connected', connectionId]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Get user's connections
app.get('/api/connections', requireAuth, async (req, res) => {
  try {
    const connections = await allQuery(`
      SELECT 
        c.id,
        c.status,
        CASE 
          WHEN c.user_id_1 = ? THEN c.user_id_2 
          ELSE c.user_id_1 
        END as user_id,
        u.name
      FROM connections c
      JOIN users u ON (
        CASE 
          WHEN c.user_id_1 = ? THEN u.id = c.user_id_2
          ELSE u.id = c.user_id_1
        END
      )
      WHERE (c.user_id_1 = ? OR c.user_id_2 = ?)
      ORDER BY c.created_at DESC
    `, [req.user.id, req.user.id, req.user.id, req.user.id]);
    
    res.json(connections);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Send a private message
app.post('/api/messages/send', requireAuth, async (req, res) => {
  const { receiverId, message } = req.body;
  const senderId = req.user.id;
  
  if (!message || message.trim() === '') {
    return res.status(400).json({ error: 'Message cannot be empty' });
  }
  
  if (senderId === receiverId) {
    return res.status(400).json({ error: 'Cannot message yourself' });
  }
  
  try {
    const connection = await getQuery(`
      SELECT * FROM connections 
      WHERE ((user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?))
      AND status = 'connected'
    `, [senderId, receiverId, receiverId, senderId]);
    
    if (!connection) {
      return res.status(403).json({ error: 'You are not connected with this user' });
    }
    
    const result = await runQuery(`
      INSERT INTO messages (sender_id, receiver_id, message, created_at)
      VALUES (?, ?, ?, ?)
    `, [senderId, receiverId, message, new Date().toISOString()]);
    
    res.json({ success: true, messageId: result.id });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Get conversation between two users
app.get('/api/messages/conversation/:otherUserId', requireAuth, async (req, res) => {
  const { otherUserId } = req.params;
  const userId = req.user.id;
  
  try {
    const connection = await getQuery(`
      SELECT * FROM connections 
      WHERE ((user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?))
      AND status = 'connected'
    `, [userId, otherUserId, otherUserId, userId]);
    
    if (!connection) {
      return res.status(403).json({ error: 'You are not connected with this user' });
    }
    
    const messages = await allQuery(`
      SELECT m.id, m.sender_id, m.receiver_id, m.message, m.created_at, u.name as sender_name
      FROM messages m
      JOIN users u ON m.sender_id = u.id
      WHERE (m.sender_id = ? AND m.receiver_id = ?) 
         OR (m.sender_id = ? AND m.receiver_id = ?)
      ORDER BY m.created_at ASC
    `, [userId, otherUserId, otherUserId, userId]);
    
    await runQuery(`
      UPDATE messages SET read_status = 1 
      WHERE receiver_id = ? AND sender_id = ?
    `, [userId, otherUserId]);
    
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Get unread message count
app.get('/api/messages/unread-count', requireAuth, async (req, res) => {
  try {
    const counts = await allQuery(`
      SELECT sender_id, COUNT(*) as count
      FROM messages
      WHERE receiver_id = ? AND read_status = 0
      GROUP BY sender_id
    `, [req.user.id]);
    
    const unreadMap = {};
    counts.forEach(c => {
      unreadMap[c.sender_id] = c.count;
    });
    
    res.json(unreadMap);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Disconnect from a user
app.delete('/api/connections/:connectionId', requireAuth, async (req, res) => {
  const { connectionId } = req.params;
  
  try {
    const connection = await getQuery('SELECT * FROM connections WHERE id = ?', [connectionId]);
    
    if (!connection) {
      return res.status(404).json({ error: 'Connection not found' });
    }
    
    if (connection.user_id_1 !== req.user.id && connection.user_id_2 !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    
    await runQuery('DELETE FROM connections WHERE id = ?', [connectionId]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});
// ADD THIS ENDPOINT TO server.js
// Place it AFTER the other connection endpoints and BEFORE the Gemini Chatbot endpoint
// GET pending connection requests FOR the current user (requests FROM other users)
app.get('/api/connections/pending/requests', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    
    const pendingRequests = await allQuery(`
      SELECT 
        c.id,
        c.user_id_1,
        u.name
      FROM connections c
      JOIN users u ON c.user_id_1 = u.id
      WHERE c.user_id_2 = ? AND c.status = 'pending'
      ORDER BY c.created_at DESC
    `, [userId]);
    
    // Transform response to ensure correct property names
    const formatted = pendingRequests.map(req => ({
      id: req.id,
      name: req.name
    }));
    
    res.json(formatted);
  } catch (err) {
    console.error('Error fetching pending requests:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// Gemini Chatbot endpoint
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const chatHits = new Map(); // ip -> request times in the last minute

const APP_GUIDE = `You are ContestBot, the assistant for ContestPub. Keep answers short and friendly.
Answer only from the facts below. If something is not listed, say you don't know.

Features (names match the top bar):
- Live and Upcoming: contests to view. Buying tickets needs login and costs wallet credits.
- Signup needs a code sent to your email (check spam), and gives 1000 free credits. The wallet balance is shown in the top bar.
- A winner is drawn by the admin and receives 5000 credits.
- Community: public comments; users can delete their own.
- Tech News: headlines posted by the admin; click a headline to read it.
- Quizzes (login needed): attempt a quiz, see your score and the correct answers. The first attempt counts on the leaderboard.
- Forgot password: use the link on the login form.
- Users: see other members and send connection requests.
- Messages: private chat with accepted connections.
- Profile: view and update account details.
- Theme dropdown: Neon Dark, Light, Ocean, Forest.
- Only the admin can create contests, quizzes and news, or moderate comments.`;

// Public data only: no user details and no quiz answers
async function buildBotPrompt() {
  try {
    const contests = await allQuery('SELECT title, status, entryFee, totalTickets, ticketsSold FROM contests');
    const news = await allQuery('SELECT title, body FROM news ORDER BY id DESC LIMIT 5');
    const quizzes = await allQuery('SELECT title, subject FROM quizzes ORDER BY id DESC LIMIT 20');
    const list = (rows, line) => rows.map(line).join('\n') || 'None right now';
    return `${APP_GUIDE}

Contests:
${list(contests, c => `- ${c.title} (${c.status}), fee ${c.entryFee}, ${c.totalTickets - c.ticketsSold} tickets left`)}

Latest tech news:
${list(news, n => `- ${n.title}: ${n.body.slice(0, 300)}`)}

Quizzes:
${list(quizzes, q => `- ${q.title} (${q.subject})`)}`;
  } catch (err) {
    console.error('Chat context error:', err.message);
    return APP_GUIDE;
  }
}

app.post('/api/chat', async (req, res) => {
  const { messages } = req.body;
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'Gemini API key not configured' });
  if (!Array.isArray(messages)) return res.status(400).json({ error: 'No messages' });

  // Simple limit so one visitor cannot burn the whole quota
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
  const recent = (chatHits.get(ip) || []).filter(t => Date.now() - t < 60000);
  if (recent.length >= 10) return res.status(429).json({ reply: 'Too many messages. Please wait a minute.' });
  chatHits.set(ip, [...recent, Date.now()]);

  const contents = messages.slice(-10).map(m => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: String(m.content || '').slice(0, 1000) }]
  }));
  // The conversation sent to Gemini has to start with the user
  while (contents.length && contents[0].role !== 'user') contents.shift();
  if (!contents.length) return res.status(400).json({ error: 'No messages' });

  const systemPrompt = await buildBotPrompt();

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents })
    });
    const data = await response.json();
    if (!response.ok) console.error('Gemini error:', response.status, data.error?.message);
    const reply = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
    res.json({ reply: reply || "Sorry, I couldn't get a response. Try again!" });
  } catch (err) {
    console.error('Chat error:', err.message);
    res.status(500).json({ error: 'Chat failed' });
  }
});

require('./content-routes')(app, requireAuth, requireAdmin);

app.listen(PORT, () => {
  console.log(`ContestPub API server with SQLite running on port ${PORT}`);
});
