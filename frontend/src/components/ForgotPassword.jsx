import React, { useState } from 'react';
import { API_URL } from '../config';

export default function ForgotPassword({ onDone }) {
  const [form, setForm] = useState({ email: '', otp: '', password: '' });
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch(`${API_URL}/api/auth/${sent ? 'reset' : 'forgot'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const data = await res.json();
      if (!res.ok) setMsg(data.error || 'Something went wrong');
      else if (!sent) { setSent(true); setMsg('If that email has an account, a code is on its way. Check spam too.'); }
      else { alert('Password changed. You can log in now.'); onDone(); }
    } catch {
      setMsg('Connection error');
    }
    setBusy(false);
  };

  const field = (key, label, type) => (
    <div>
      <label>{label}</label>
      <input type={type} required value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })}
        style={{ color: 'var(--text-primary)', background: 'var(--bg-secondary)' }} />
    </div>
  );

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
      {field('email', 'Email', 'email')}
      {sent && field('otp', '6-digit code', 'text')}
      {sent && field('password', 'New password', 'password')}
      {msg && <p>{msg}</p>}
      <button type="submit" className="btn-primary" disabled={busy}>{sent ? 'Change password' : 'Send code'}</button>
      <button type="button" className="nav-btn" onClick={onDone}>Back to login</button>
    </form>
  );
}
