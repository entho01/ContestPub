import { API_URL } from '../config';

export async function api(path, token, method = 'GET', body) {
  const res = await fetch(`${API_URL}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

export const box = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: 12, padding: 18, marginBottom: 14 };
export const field = { display: 'block', width: '100%', padding: 10, marginBottom: 8, borderRadius: 8, border: '1px solid var(--card-border)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', font: 'inherit' };
