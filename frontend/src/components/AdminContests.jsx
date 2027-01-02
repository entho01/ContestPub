import React, { useState, useEffect } from 'react';
import { api, box, field } from './contentApi';

const blank = { title: '', description: '', entryFee: '', totalTickets: '', maxPerUser: 2, status: 'live', date: '' };

// datetime-local needs local time without a zone
const toInput = iso => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function AdminContests({ token, onChange }) {
  const [contests, setContests] = useState([]);
  const [form, setForm] = useState(blank);
  const [msg, setMsg] = useState('');

  const load = () => api('/contests', token).then(setContests).catch(e => setMsg(e.message));
  useEffect(() => { load(); }, []);

  const run = async (fn, done) => {
    try {
      const result = await fn();
      setMsg(typeof done === 'function' ? done(result) : done);
      load();
      onChange?.();
      return true;
    } catch (e) { setMsg(e.message); return false; }
  };

  const set = key => e => setForm(f => ({ ...f, [key]: e.target.value }));
  const input = (key, placeholder, type = 'text') => (
    <input style={field} type={type} placeholder={placeholder} value={form[key]} onChange={set(key)} />
  );

  const save = async () => {
    const entryFee = Number(form.entryFee), totalTickets = Number(form.totalTickets);
    if (!form.title.trim() || form.entryFee === '' || !Number.isInteger(entryFee) || entryFee < 0 || !Number.isInteger(totalTickets) || totalTickets < 1)
      return setMsg('Enter a title, an entry fee (0 or more) and a ticket count (1 or more).');
    if (form.status === 'upcoming' && !toInput(form.date)) return setMsg('Choose the start date and time.');
    if (form.id && totalTickets < form.ticketsSold) return setMsg(`${form.ticketsSold} tickets are already sold.`);
    const date = form.status === 'live' ? 'Live Now' : form.status === 'upcoming' ? new Date(form.date).toISOString() : form.date;
    const maxPerUser = Number(form.maxPerUser);
    if (!Number.isInteger(maxPerUser) || maxPerUser < 1 || maxPerUser > 100) return setMsg('Tickets per user must be 1 to 100.');
    const body = { ...form, entryFee, totalTickets, maxPerUser, date };
    const ok = await run(() => api(form.id ? `/contests/${form.id}` : '/contests', token, form.id ? 'PUT' : 'POST', body), 'Saved');
    if (ok) setForm(blank);
  };

  const removeContest = c => window.confirm(`Delete "${c.title}"? Its tickets are deleted and entry fees are NOT refunded.`)
    && run(() => api(`/contests/${c.id}`, token, 'DELETE'), 'Contest deleted');
  const removeUser = (c, u) => window.confirm(`Remove ${u.name} from "${c.title}" and refund the entry fee?`)
    && run(() => api('/admin/remove-user', token, 'DELETE', { contestId: c.id, phone: u.phone }), 'User removed and refunded');
  const draw = c => window.confirm(`Draw the winner for "${c.title}" now? This ends the contest and cannot be undone.`)
    && run(() => api('/admin/draw-winner', token, 'POST', { contestId: c.id }), r => `Winner: ${r.winner.name} (${r.winner.ticketId})`);

  return (
    <div>
      <div style={box}>
        <h3>{form.id ? 'Edit contest' : 'New contest'}</h3>
        {input('title', 'Title')}
        <textarea style={field} rows={3} placeholder="Description" value={form.description} onChange={set('description')} />
        {input('entryFee', 'Entry fee (credits)', 'number')}
        {input('totalTickets', 'Total tickets', 'number')}
        <label>Max tickets per user</label>
        {input('maxPerUser', 'Max tickets per user', 'number')}
        <select style={field} value={form.status} onChange={set('status')}>
          <option value="live">Live</option>
          <option value="upcoming">Upcoming</option>
          <option value="completed">Completed</option>
        </select>
        {form.status === 'upcoming' && (
          <input style={field} type="datetime-local" value={toInput(form.date)} onChange={set('date')} />
        )}
        <button className="nav-btn active" onClick={save}>{form.id ? 'Update' : 'Create'}</button>
        {form.id && <button className="nav-btn" onClick={() => setForm(blank)}>Cancel</button>}
      </div>
      {msg && <p>{msg}</p>}
      {contests.map(c => (
        <div key={c.id} style={box}>
          <strong>{c.title}</strong>
          <p>{c.status} · fee {c.entryFee} · sold {c.ticketsSold}/{c.totalTickets} · max {c.maxPerUser} per user</p>
          <button className="nav-btn" onClick={() => { setForm(c); setMsg(''); window.scrollTo(0, 0); }}>Edit</button>
          {c.status === 'live' && <button className="nav-btn" onClick={() => draw(c)}>Draw winner</button>}
          <button className="nav-btn" onClick={() => removeContest(c)}>Delete</button>
          {c.enrolledUsers?.map(u => (
            <div key={u.phone}>
              {u.name} ({u.phone}) · {u.count} ticket(s){' '}
              {c.status !== 'completed' && <button className="nav-btn" onClick={() => removeUser(c, u)}>Remove and refund</button>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
