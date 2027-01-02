const { getQuery, runQuery, allQuery } = require('./db-pg');

const text = v => (typeof v === 'string' ? v.trim() : '');
const now = () => new Date().toISOString();
const load = id => getQuery('SELECT * FROM quizzes WHERE id = ?', [Number(id) || 0]);
// Express 4 does not catch errors from async handlers
const safe = fn => (req, res) => fn(req, res).catch(err => {
  console.error(err.message);
  res.status(500).json({ error: 'Database error' });
});

// No options = typed answer. Otherwise the answer must be one of the options.
function cleanQuestions(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const out = list.map(q => ({
    question: text(q?.question),
    options: Array.isArray(q?.options) ? q.options.map(text).filter(Boolean) : [],
    answer: text(q?.answer),
  }));
  const ok = q => q.question && q.answer && (!q.options.length || (q.options.length > 1 && q.options.includes(q.answer)));
  return out.every(ok) ? out : null;
}

module.exports = (app, requireAuth, requireAdmin) => {
  const admin = [requireAuth, requireAdmin];

  // Users get questions without answers
  app.get('/api/quizzes', requireAuth, safe(async (req, res) => {
    const rows = await allQuery('SELECT * FROM quizzes ORDER BY id DESC');
    res.json(rows.map(r => ({ ...r, questions: JSON.parse(r.questions).map(({ question, options }) => ({ question, options })) })));
  }));

  app.get('/api/admin/quizzes/:id', admin, safe(async (req, res) => {
    const row = await load(req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ ...row, questions: JSON.parse(row.questions) });
  }));

  const saveQuiz = safe(async (req, res) => {
    const title = text(req.body.title), subject = text(req.body.subject);
    const questions = cleanQuestions(req.body.questions);
    if (!title || !subject || !questions) return res.status(400).json({ error: 'Need title, subject, and complete questions (answer must match an option)' });
    const values = [title, subject, JSON.stringify(questions)];
    if (req.params.id) await runQuery('UPDATE quizzes SET title=?, subject=?, questions=? WHERE id=?', [...values, req.params.id]);
    else await runQuery('INSERT INTO quizzes (title, subject, questions, created_at) VALUES (?,?,?,?)', [...values, now()]);
    res.json({ success: true });
  });
  app.post('/api/quizzes', admin, saveQuiz);
  app.put('/api/quizzes/:id', admin, saveQuiz);

  app.post('/api/quizzes/:id/submit', requireAuth, safe(async (req, res) => {
    const row = await load(req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    const given = req.body.answers || [];
    const questions = JSON.parse(row.questions);
    const review = questions.map((q, i) => ({
      question: q.question, given: text(given[i]), answer: q.answer,
      correct: text(given[i]).toLowerCase() === q.answer.toLowerCase(),
    }));
    const score = review.filter(r => r.correct).length;
    // Only the first attempt counts, because the answers are shown afterwards
    await runQuery('INSERT INTO quiz_scores (quiz_id, userId, score, total, created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING',
      [row.id, req.user.id, score, questions.length, now()]);
    res.json({ score, total: questions.length, review });
  }));

  app.get('/api/leaderboard', requireAuth, safe(async (req, res) => {
    res.json(await allQuery('SELECT u.id, u.name, SUM(s.score) AS points, COUNT(*) AS quizzes FROM quiz_scores s JOIN users u ON u.id = s.userId GROUP BY u.id, u.name ORDER BY points DESC, quizzes ASC LIMIT 10'));
  }));

  app.get('/api/news', safe(async (req, res) => res.json(await allQuery('SELECT * FROM news ORDER BY id DESC LIMIT 100'))));

  const saveNews = safe(async (req, res) => {
    const title = text(req.body.title), body = text(req.body.body), link = text(req.body.link);
    if (!title || !body) return res.status(400).json({ error: 'Title and body are required' });
    if (link && !/^https?:\/\//i.test(link)) return res.status(400).json({ error: 'Link must start with http:// or https://' });
    if (req.params.id) await runQuery('UPDATE news SET title=?, body=?, link=? WHERE id=?', [title, body, link, req.params.id]);
    else await runQuery('INSERT INTO news (title, body, link, created_at) VALUES (?,?,?,?)', [title, body, link, now()]);
    res.json({ success: true });
  });
  app.post('/api/news', admin, saveNews);
  app.put('/api/news/:id', admin, saveNews);

  app.get('/api/admin/community-comments', admin, safe(async (req, res) => {
    res.json(await allQuery('SELECT c.id, c.message, c.date AS createdAt, u.name AS userName FROM comments c JOIN users u ON c.userId = u.id ORDER BY c.date DESC'));
  }));
  app.delete('/api/admin/comments/:id', admin, safe(async (req, res) => {
    await runQuery('DELETE FROM comments WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  }));

  for (const table of ['quizzes', 'news'])
    app.delete(`/api/${table}/:id`, admin, safe(async (req, res) => {
      await runQuery(`DELETE FROM ${table} WHERE id = ?`, [req.params.id]);
      if (table === 'quizzes') await runQuery('DELETE FROM quiz_scores WHERE quiz_id = ?', [req.params.id]);
      res.json({ success: true });
    }));
};
