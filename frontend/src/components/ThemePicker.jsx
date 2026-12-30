import React, { useState, useEffect } from 'react';

const THEMES = [['neon', 'Neon Dark'], ['light', 'Light'], ['ocean', 'Ocean'], ['forest', 'Forest']];

const saved = () => {
  try { return localStorage.getItem('theme') || 'neon'; } catch { return 'neon'; }
};

export default function ThemePicker() {
  const [theme, setTheme] = useState(saved);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); } catch { /* storage blocked */ }
  }, [theme]);

  return (
    <select
      aria-label="Theme"
      value={theme}
      onChange={e => setTheme(e.target.value)}
      style={{ padding: 8, borderRadius: 8, border: '1px solid var(--card-border)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', font: 'inherit' }}
    >
      {THEMES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
  );
}
