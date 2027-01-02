import React, { useState, useEffect } from 'react';
import { api, box, field } from './contentApi';

export function TechNews() {
  const [news, setNews] = useState([]);
  useEffect(() => { api('/news').then(setNews).catch(() => {}); }, []);
  return (
    <div>
      <h2>Daily Tech News</h2>
      {!news.length && <p>No news yet.</p>}
      {news.map(n => (
        <details key={n.id} style={box}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>{n.title}</summary>
          <p style={{ whiteSpace: 'pre-wrap' }}>{n.body}</p>
          {n.link && <p><a href={n.link} target="_blank" rel="noreferrer">Read source</a></p>}
          <small style={{ color: 'var(--text-muted)' }}>{new Date(n.created_at).toLocaleDateString()}</small>
        </details>
      ))}
    </div>
  );
}

function Quiz({ quiz, token, onDone }) {
  const [answers, setAnswers] = useState([]);
  const [result, setResult] = useState('');
  const [review, setReview] = useState([]);
  const pick = (i, v) => setAnswers(a => Object.assign([...a], { [i]: v }));
  const submit = () => api(`/quizzes/${quiz.id}/submit`, token, 'POST', { answers })
    .then(r => { setResult(`Score: ${r.score}/${r.total}`); setReview(r.review); onDone(); }).catch(e => setResult(e.message));

  return (
    <details style={box}>
      <summary>{quiz.title} ({quiz.subject})</summary>
      {quiz.questions.map((q, i) => (
        <div key={i} style={{ margin: '14px 0' }}>
          <p>{i + 1}. {q.question}</p>
          {q.options.length ? q.options.map(o => (
            <label key={o} style={{ display: 'block' }}>
              <input type="radio" name={`q${quiz.id}-${i}`} onChange={() => pick(i, o)} /> {o}
            </label>
          )) : <input style={field} placeholder="Your answer" onChange={e => pick(i, e.target.value)} />}
        </div>
      ))}
      <button className="nav-btn active" onClick={submit}>Submit</button>
      {result && <p>{result}</p>}
      {review.map((r, i) => (
        <p key={i} style={{ color: r.correct ? 'var(--accent-green)' : '#ef4444' }}>
          {r.correct ? '✓' : '✗'} {r.question} Correct answer: {r.answer}
        </p>
      ))}
    </details>
  );
}

export function Quizzes({ token }) {
  const [quizzes, setQuizzes] = useState([]);
  const [board, setBoard] = useState([]);
  const loadBoard = () => api('/leaderboard', token).then(setBoard).catch(() => {});
  useEffect(() => { loadBoard(); }, [token]);
  useEffect(() => { api('/quizzes', token).then(setQuizzes).catch(() => {}); }, [token]);
  return (
    <div>
      <h2>Quizzes</h2>
      {!quizzes.length && <p>No quizzes yet.</p>}
      {quizzes.map(q => <Quiz key={q.id} quiz={q} token={token} onDone={loadBoard} />)}
      {board.length > 0 && (
        <div style={box}>
          <h3>Leaderboard (first attempts)</h3>
          <ol>{board.map(p => <li key={p.id}>{p.name}: {p.points} points, {p.quizzes} quiz(zes)</li>)}</ol>
        </div>
      )}
    </div>
  );
}
