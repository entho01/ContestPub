import React, { useState, useEffect } from 'react';
import { api, box, field } from './contentApi';

const blankQ = () => ({ question: '', options: [], answer: '' });
const blank = { quizzes: { title: '', subject: '', questions: [blankQ()] }, news: { title: '', body: '', link: '' } };

export default function AdminContent({ token, type }) {
  const [items, setItems] = useState([]);
  const [forms, setForms] = useState([blank[type]]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api(`/${type}`, token).then(setItems).catch(e => setMsg(e.message));
  useEffect(() => { load(); }, []);

  const set = (k, patch) => setForms(all => all.map((f, n) => (n === k ? { ...f, ...patch } : f)));
  const drop = k => setForms(all => (all.length > 1 ? all.filter((_, n) => n !== k) : [blank[type]]));

  const publish = async () => {
    setBusy(true);
    const failed = [], errors = [];
    for (const [k, f] of forms.entries()) {
      try {
        await api(f.id ? `/${type}/${f.id}` : `/${type}`, token, f.id ? 'PUT' : 'POST', f);
      } catch (e) {
        failed.push(f);
        errors.push(forms.length > 1 ? `${f.title || `Quiz ${k + 1}`}: ${e.message}` : e.message);
      }
    }
    setForms(failed.length ? failed : [blank[type]]);
    setMsg(errors.length ? `Not saved. ${errors.join('; ')}` : 'Saved');
    setBusy(false);
    load();
  };

  const remove = async item => {
    if (!window.confirm('Delete this?')) return;
    try {
      await api(`/${type}/${item.id}`, token, 'DELETE');
      setForms(all => (all.some(f => f.id === item.id) ? [blank[type]] : all));
      load();
    } catch (e) { setMsg(e.message); }
  };

  const edit = async item => {
    try {
      const full = type === 'news' ? item : await api(`/admin/quizzes/${item.id}`, token);
      // News edits one post; quizzes keep any drafts already being written
      setForms(all => type === 'news' ? [full] : [
        ...all.filter(f => f.id !== full.id && JSON.stringify(f) !== JSON.stringify(blank[type])), full,
      ]);
      setMsg('');
    } catch (e) { setMsg(e.message); }
  };

  const editor = (form, k) => {
    const setQ = (i, patch) => set(k, { questions: form.questions.map((q, n) => (n === i ? { ...q, ...patch } : q)) });
    const input = (key, placeholder) => (
      <input style={field} placeholder={placeholder} value={form[key] || ''} onChange={e => set(k, { [key]: e.target.value })} />
    );
    return (
      <div key={k} style={box}>
        {input('title', type === 'news' ? 'Headline' : 'Quiz title')}
        {type === 'news' ? (
          <>
            <textarea style={field} rows={4} placeholder="News text" value={form.body} onChange={e => set(k, { body: e.target.value })} />
            {input('link', 'Source link (optional)')}
          </>
        ) : (
          <>
            {input('subject', 'Subject')}
            {form.questions.map((q, i) => (
              <div key={i} style={box}>
                <input style={field} placeholder={`Question ${i + 1}`} value={q.question} onChange={e => setQ(i, { question: e.target.value })} />
                <textarea style={field} rows={4} placeholder="Options, one per line (leave empty for a typed answer)" value={q.options.join('\n')} onChange={e => setQ(i, { options: e.target.value.split('\n') })} />
                <input style={field} placeholder="Correct answer (same text as the option)" value={q.answer} onChange={e => setQ(i, { answer: e.target.value })} />
                <button className="nav-btn" onClick={() => set(k, { questions: form.questions.filter((_, n) => n !== i) })}>Remove question</button>
              </div>
            ))}
            <button className="nav-btn" onClick={() => set(k, { questions: [...form.questions, blankQ()] })}>+ Add question</button>
          </>
        )}
        {(forms.length > 1 || form.id) && <button className="nav-btn" onClick={() => drop(k)}>{form.id ? 'Cancel edit' : 'Remove quiz'}</button>}
      </div>
    );
  };

  return (
    <div>
      {forms.map(editor)}
      <div style={{ marginBottom: 20 }}>
        {type === 'quizzes' && <button className="nav-btn" disabled={busy} onClick={() => setForms(all => [...all, blank.quizzes])}>+ Add another quiz</button>}
        <button className="nav-btn active" disabled={busy} onClick={publish}>{forms.length > 1 ? `Save all (${forms.length})` : forms[0].id ? 'Update' : 'Publish'}</button>
        {msg && <p>{msg}</p>}
      </div>
      {items.map(item => (
        <div key={item.id} style={box}>
          <strong>{item.title}</strong> {item.subject && `(${item.subject})`}{' '}
          <button className="nav-btn" onClick={() => edit(item)}>Edit</button>
          <button className="nav-btn" onClick={() => remove(item)}>Delete</button>
        </div>
      ))}
    </div>
  );
}
