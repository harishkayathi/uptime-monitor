import React, { useState, useEffect, useCallback } from 'react';
import './App.css';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

function StatusDot({ status }) {
  if (!status) return <span className="dot dot-unknown" title="No data yet" />;
  return (
    <span
      className={`dot ${status === 'up' ? 'dot-up' : 'dot-down'}`}
      title={status === 'up' ? 'Up' : 'Down'}
    />
  );
}

function ResponseTime({ ms }) {
  if (ms == null) return <span className="rt-na">—</span>;
  const val = Math.round(ms);
  const cls = val < 300 ? 'rt-fast' : val < 800 ? 'rt-mid' : 'rt-slow';
  return <span className={`rt ${cls}`}>{val} ms</span>;
}

function TimeAgo({ ts }) {
  if (!ts) return <span className="time-ago">—</span>;
  const diff = Math.floor((Date.now() - new Date(ts + 'Z').getTime()) / 1000);
  const label =
    diff < 5 ? 'just now' :
    diff < 60 ? `${diff}s ago` :
    diff < 3600 ? `${Math.floor(diff / 60)}m ago` :
    `${Math.floor(diff / 3600)}h ago`;
  return <span className="time-ago" title={ts}>{label}</span>;
}

function HistoryBar({ checks }) {
  if (!checks || checks.length === 0) return null;
  const recent = [...checks].reverse().slice(-20);
  return (
    <div className="history-bar">
      {recent.map((c, i) => (
        <span
          key={i}
          className={`hbar-seg ${c.status === 'up' ? 'hbar-up' : 'hbar-down'}`}
          title={`${c.status} · ${c.checked_at}`}
        />
      ))}
    </div>
  );
}

function URLCard({ entry, onDelete }) {
  const [history, setHistory] = useState(null);
  const [expanded, setExpanded] = useState(false);

  const loadHistory = useCallback(async () => {
    const r = await fetch(`${API}/urls/${entry.id}/history?limit=20`);
    const d = await r.json();
    setHistory(d.checks);
  }, [entry.id]);

  useEffect(() => {
    if (expanded) loadHistory();
  }, [expanded, loadHistory]);

  const lc = entry.latest_check;
  const isUp = lc?.status === 'up';
  const isDown = lc?.status === 'down';

  return (
    <div className={`card ${isUp ? 'card-up' : isDown ? 'card-down' : 'card-pending'}`}>
      <div className="card-main">
        <div className="card-left">
          <StatusDot status={lc?.status} />
          <div className="card-info">
            <span className="card-label">{entry.label || entry.url}</span>
            <a className="card-url" href={entry.url} target="_blank" rel="noreferrer">
              {entry.url}
            </a>
          </div>
        </div>
        <div className="card-right">
          <ResponseTime ms={lc?.response_time_ms} />
          <TimeAgo ts={lc?.checked_at} />
          {lc?.status_code && (
            <span className="status-code">HTTP {lc.status_code}</span>
          )}
          <button
            className="btn-ghost"
            onClick={() => setExpanded(e => !e)}
            title="Show history"
          >
            {expanded ? '▲' : '▼'}
          </button>
          <button
            className="btn-delete"
            onClick={() => onDelete(entry.id)}
            title="Remove"
          >
            ✕
          </button>
        </div>
      </div>
      {expanded && (
        <div className="card-detail">
          <span className="detail-label">Last 20 checks</span>
          <HistoryBar checks={history} />
          {history && history.length === 0 && (
            <span className="detail-empty">No checks yet.</span>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [urls, setUrls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [urlInput, setUrlInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [pinging, setPinging] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(null);

  const fetchUrls = useCallback(async () => {
    try {
      const r = await fetch(`${API}/urls`);
      const d = await r.json();
      setUrls(d);
      setLastRefresh(new Date());
    } catch {
      setError('Cannot reach the backend. Is it running?');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUrls();
    const id = setInterval(fetchUrls, 15000);
    return () => clearInterval(id);
  }, [fetchUrls]);

  const handleAdd = async () => {
    setError('');
    let url = urlInput.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    setAdding(true);
    try {
      const r = await fetch(`${API}/urls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, label: labelInput.trim() }),
      });
      if (r.status === 409) { setError('URL already registered.'); return; }
      if (!r.ok) { setError('Failed to add URL.'); return; }
      setUrlInput('');
      setLabelInput('');
      await fetchUrls();
    } catch {
      setError('Network error.');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id) => {
    await fetch(`${API}/urls/${id}`, { method: 'DELETE' });
    setUrls(prev => prev.filter(u => u.id !== id));
  };

  const handlePingNow = async () => {
    setPinging(true);
    await fetch(`${API}/ping-now`, { method: 'POST' });
    await fetchUrls();
    setPinging(false);
  };

  const upCount = urls.filter(u => u.latest_check?.status === 'up').length;
  const downCount = urls.filter(u => u.latest_check?.status === 'down').length;

  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-icon">◉</span>
            <h1>Uptime Monitor</h1>
          </div>
          <div className="header-meta">
            {lastRefresh && (
              <span className="refresh-time">
                refreshed {lastRefresh.toLocaleTimeString()}
              </span>
            )}
            <button
              className="btn-ping"
              onClick={handlePingNow}
              disabled={pinging}
            >
              {pinging ? 'Pinging…' : '⟳ Ping Now'}
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        {/* Stats bar */}
        {urls.length > 0 && (
          <div className="stats-bar">
            <div className="stat">
              <span className="stat-num">{urls.length}</span>
              <span className="stat-label">monitored</span>
            </div>
            <div className="stat">
              <span className="stat-num stat-up">{upCount}</span>
              <span className="stat-label">up</span>
            </div>
            <div className="stat">
              <span className="stat-num stat-down">{downCount}</span>
              <span className="stat-label">down</span>
            </div>
            <div className="stat">
              <span className="stat-num">
                {urls.length > 0 ? Math.round((upCount / urls.length) * 100) : 100}%
              </span>
              <span className="stat-label">availability</span>
            </div>
          </div>
        )}

        {/* Add URL form */}
        <div className="add-form">
          <h2 className="section-title">Add a URL</h2>
          <div className="form-row">
            <input
              className="input"
              type="text"
              placeholder="https://example.com"
              value={urlInput}
              onChange={e => setUrlInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            <input
              className="input input-label"
              type="text"
              placeholder="Label (optional)"
              value={labelInput}
              onChange={e => setLabelInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            <button
              className="btn-add"
              onClick={handleAdd}
              disabled={adding || !urlInput.trim()}
            >
              {adding ? 'Adding…' : '+ Add'}
            </button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>

        {/* URL list */}
        <div className="url-list">
          <h2 className="section-title">
            Monitored URLs
            {urls.length > 0 && <span className="count-badge">{urls.length}</span>}
          </h2>
          {loading ? (
            <div className="empty-state">Loading…</div>
          ) : urls.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">◎</span>
              <p>No URLs yet. Add one above to start monitoring.</p>
            </div>
          ) : (
            urls.map(entry => (
              <URLCard key={entry.id} entry={entry} onDelete={handleDelete} />
            ))
          )}
        </div>
      </main>

      <footer className="footer">
        Checks run every 60 seconds · UI refreshes every 15 seconds
      </footer>
    </div>
  );
}
