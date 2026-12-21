import { useEffect, useState } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './components/Home';
import { loadCatalog } from './lib/catalog';
import GamePage from './pages/GamePage';
import Genre from './pages/Genre';
import MyPC from './pages/MyPC';
import Tool from './pages/Tool';

function NotFound() {
  useEffect(() => {
    document.title = 'Page not found — Vault Catalog';
  }, []);
  return (
    <div className="container page-pad">
      <div className="empty-state">
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <p>The page you asked for does not exist.</p>
        <Link to="/" className="btn btn-primary">
          Back to all games
        </Link>
      </div>
    </div>
  );
}

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let live = true;
    loadCatalog()
      .then(() => {
        if (live) setStatus('ready');
      })
      .catch(() => {
        if (live) setStatus('error');
      });
    return () => {
      live = false;
    };
  }, []);

  if (status === 'loading') {
    return (
      <div className="container page-pad">
        <div className="empty-state">
          <p className="eyebrow">VAULT CATALOG</p>
          <h1>Loading the game catalog…</h1>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="container page-pad">
        <div className="empty-state">
          <p className="eyebrow">CONNECTION PROBLEM</p>
          <h1>Could not load the game catalog</h1>
          <p>Check your connection and try again.</p>
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/genre/:slug" element={<Genre />} />
        <Route path="/game/:slug" element={<GamePage />} />
        <Route path="/my-pc" element={<MyPC />} />
        <Route path="/tool" element={<Tool />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
