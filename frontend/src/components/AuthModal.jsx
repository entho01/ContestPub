import ForgotPassword from './ForgotPassword';
import { API_URL } from '../config';
import React, { useState } from 'react';
import { X, LogIn, UserPlus } from 'lucide-react';

export default function AuthModal({ onClose, onAuthSuccess, initialMode = 'login' }) {
  const [mode, setMode] = useState(initialMode); // 'login', 'register' or 'forgot'
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const sendCode = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/api/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, email })
      });
      const data = await res.json();
      if (res.ok) setCodeSent(true);
      else setError(data.error || 'Could not send the code');
    } catch {
      setError('Connection error. Is the server running?');
    }
    setLoading(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!phone || !password) {
      setError('Phone and password are required');
      return;
    }
    if (mode === 'register' && !name) {
      setError('Name is required for registration');
      return;
    }

    if (mode === 'register' && !email) {
      setError('Email is required for registration');
      return;
    }
    if (mode === 'register' && !codeSent) {
      sendCode();
      return;
    }

    setLoading(true);
    setError('');

    let response;
    let data;

    // Step 1: Make Network Request
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = mode === 'login'
        ? { phone, password }
        : { phone, password, name, email, otp };

      response = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      data = await response.json();
    } catch (networkErr) {
      console.error("Network error during fetch:", networkErr);
      setError('Connection error. Is the server running?');
      setLoading(false);
      return;
    }

    // Step 2: Handle API Response & Parent State Separately
    try {
      if (response.ok) {
        if (typeof onAuthSuccess === 'function') {
          onAuthSuccess(data.token, data.user);
        }
      } else {
        setError(data.error || data.message || 'Authentication failed');
      }
    } catch (parentErr) {
      console.error("Error executing onAuthSuccess in parent component:", parentErr);
      setError('Login succeeded, but failed to load user session.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content glass-panel" style={{ maxWidth: '400px' }}>
        <button className="modal-close" onClick={onClose}><X size={20} /></button>

        <h2 style={{ textAlign: 'center', marginBottom: '10px' }}>
          {mode === 'login' ? 'Welcome Back' : mode === 'forgot' ? 'Reset Password' : 'Create Account'}
        </h2>
        <p style={{ textAlign: 'center', color: 'var(--text-secondary)', marginBottom: '25px', fontSize: '0.9rem' }}>
          {mode === 'login' ? 'Login with your phone and password' : mode === 'forgot' ? 'We will email you a code' : 'Get 1,000 free credits on signup!'}
        </p>

        {error && <div className="error-message" style={{ marginBottom: '20px' }}>{error}</div>}

        {mode === 'forgot' ? <ForgotPassword onDone={() => { setError(''); setMode('login'); }} /> : (
        <>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          {mode === 'register' && (
            <>
              <div>
                <label>Full Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="John Doe"
                  required
                  style={{ color: 'var(--text-primary)', background: 'var(--bg-secondary)' }}
                />
              </div>
              <div>
                <label>Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setCodeSent(false); }}
                  required
                  placeholder="john@example.com"
                  style={{ color: 'var(--text-primary)', background: 'var(--bg-secondary)' }}
                />
              </div>
            </>
          )}

          <div>
            <label>Phone Number</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '')); setCodeSent(false); }}
              placeholder="e.g. 9876543210"
              required
              style={{ color: 'var(--text-primary)', background: 'var(--bg-secondary)' }}
            />
          </div>

          <div>
            <label>Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              style={{ color: 'var(--text-primary)', background: 'var(--bg-secondary)' }}
            />
          </div>

          {mode === 'register' && codeSent && (
            <div>
              <label>Code sent to your email (check spam too)</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="6-digit code"
                required
                style={{ color: 'var(--text-primary)', background: 'var(--bg-secondary)' }}
              />
              <button type="button" className="nav-btn" onClick={sendCode} disabled={loading}>Resend code</button>
            </div>
          )}

          <button 
            type="submit" 
            className="btn-primary" 
            style={{ width: '100%', marginTop: '10px', padding: '12px' }} 
            disabled={loading}
          >
            {loading ? 'Processing...' : mode === 'login' ? 'Login' : codeSent ? 'Verify and register' : 'Send code'}
          </button>
        </form>
        {mode === 'login' && (
          <p style={{ textAlign: 'center', marginTop: 12 }}>
            <button type="button" className="nav-btn" onClick={() => { setError(''); setMode('forgot'); }}>Forgot password?</button>
          </p>
        )}

        <div style={{ textAlign: 'center', marginTop: '20px', fontSize: '0.9rem', color: 'var(--text-muted)' }}>
          {mode === 'login' ? (
            <p>Don't have an account? <span style={{ color: 'var(--accent-purple)', cursor: 'pointer', fontWeight: 600 }} onClick={() => setMode('register')}>Sign up</span></p>
          ) : (
            <p>Already have an account? <span style={{ color: 'var(--accent-purple)', cursor: 'pointer', fontWeight: 600 }} onClick={() => setMode('login')}>Login</span></p>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
