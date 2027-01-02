import React, { useState, useEffect } from 'react';
import { Calendar, Ticket, Clock, Trophy, ShieldAlert } from 'lucide-react';

export default function ContestCard({ contest, onBuyTickets, isLoggedIn, onAuthRequest }) {
  const [askLogin, setAskLogin] = useState(false);
  const [timeLeft, setTimeLeft] = useState('');
  const [percentSold, setPercentSold] = useState(0);

  // Calculates the ticking countdown timer
  useEffect(() => {
    if (contest.status === 'ended' || contest.status === 'completed') {
      setTimeLeft('Contest Ended');
      return;
    }

    // The server stores one `date`: 'Live Now' for live contests, a start time for upcoming ones
    const targetDate = new Date(contest.date);
    if (Number.isNaN(targetDate.getTime())) {
      setTimeLeft(contest.status === 'upcoming' ? 'Soon' : 'Open now');
      return;
    }

    const updateTimer = () => {
      const now = new Date();
      const diff = targetDate - now;

      if (diff <= 0) {
        setTimeLeft(contest.status === 'upcoming' ? 'Starting...' : 'Ending...');
        return;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      let parts = [];
      if (days > 0) parts.push(`${days}d`);
      parts.push(`${hours.toString().padStart(2, '0')}h`);
      parts.push(`${minutes.toString().padStart(2, '0')}m`);
      parts.push(`${seconds.toString().padStart(2, '0')}s`);

      setTimeLeft(parts.join(' '));
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [contest]);

  // Calculates capacity fill percentage
  useEffect(() => {
    const sold = contest.ticketsSold || 0;
    const cap = contest.totalTickets || 10000;
    setPercentSold(Math.min(100, Math.floor((sold / cap) * 100)));
  }, [contest.ticketsSold, contest.totalTickets]);

  const getStatusBadge = () => {
    switch (contest.status) {
      case 'live':
        return <span className="badge badge-live">● Live</span>;
      case 'upcoming':
        return <span className="badge badge-upcoming">Upcoming</span>;
      case 'ended':
      default:
        return <span className="badge badge-ended">Ended</span>;
    }
  };

  return (
    <div className="contest-card glass-panel">
      <div className="contest-image-wrapper">
        <img src={contest.image} alt={contest.title} className="contest-image" />
        <div className="contest-badge-pos">{getStatusBadge()}</div>
        <div className="contest-price-tag">{contest.entryFee} credits / ticket</div>
      </div>

      <div className="contest-content">
        <h3 className="contest-title">{contest.title}</h3>
        <p className="contest-description">{contest.description}</p>

        {/* Capacity Bar */}
        <div className="ticket-meter-container">
          <div className="ticket-meter-labels">
            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Ticket size={14} /> 
              Tickets Sold: {(contest.ticketsSold || 0).toLocaleString()} / {(contest.totalTickets || 10000).toLocaleString()}
            </span>
            <span className={percentSold >= 90 ? 'ticket-capacity-alert' : ''}>
              {percentSold}% Sold
            </span>
          </div>
          <div className="ticket-meter-bg">
            <div 
              className={`ticket-meter-fill ${percentSold >= 100 ? 'full' : ''}`} 
              style={{ width: `${percentSold}%` }}
            ></div>
          </div>
        </div>

        {/* Card Footer / Action */}
        <div className="contest-footer">
          <div className="timer-container">
            <Clock size={16} style={{ color: 'var(--text-secondary)' }} />
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {contest.status === 'upcoming' ? 'Starts in:' : 'Status:'}
            </span>
            <span className="timer-digits">{timeLeft}</span>
          </div>

          {contest.status === 'live' && (
            <div style={{ position: 'relative' }}>
              {askLogin && !isLoggedIn && (
                <div role="dialog" style={{ position: 'absolute', bottom: 'calc(100% + 10px)', right: 0, width: 220, padding: 14, borderRadius: 12, zIndex: 20, textAlign: 'center', background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--card-border)', boxShadow: '0 8px 30px rgba(0,0,0,0.35)' }}>
                  <p style={{ margin: '0 0 10px', fontSize: '0.85rem' }}>To buy a ticket, sign up or log in</p>
                  <button className="btn-primary" style={{ padding: '6px 12px', fontSize: '0.8rem', marginRight: 8 }} onClick={() => { setAskLogin(false); onAuthRequest('register'); }}>Sign up</button>
                  <button className="nav-btn" onClick={() => { setAskLogin(false); onAuthRequest('login'); }}>Log in</button>
                </div>
              )}
              <button
                className="btn-primary"
                style={{ padding: '8px 16px', fontSize: '0.85rem' }}
                onClick={() => (isLoggedIn ? onBuyTickets(contest) : setAskLogin(v => !v))}
                disabled={contest.ticketsSold >= contest.totalTickets}
              >
                {contest.ticketsSold >= contest.totalTickets ? 'Sold Out' : 'Buy Ticket'}
              </button>
            </div>
          )}

          {contest.status === 'upcoming' && (
            <button 
              className="btn-secondary" 
              style={{ padding: '8px 16px', fontSize: '0.85rem', cursor: 'not-allowed' }}
              disabled
            >
              Opening Soon
            </button>
          )}

          {contest.status === 'ended' && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
              {contest.winnerPhone ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--accent-green)', fontSize: '0.85rem', fontWeight: 700 }}>
                  <Trophy size={14} /> Winner: {contest.winnerPhone === '8468056356' ? 'Admin' : contest.winnerPhone}
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                  No Winner Drawn
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
