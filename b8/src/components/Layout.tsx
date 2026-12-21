import { FormEvent, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import ScrollToTop from './ScrollToTop';

export default function Layout() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    navigate(q.trim() ? `/?q=${encodeURIComponent(q.trim())}` : '/');
    setQ('');
  };

  return (
    <div className="app">
      <ScrollToTop />
      <header className="site-header">
        <div className="container header-inner">
          <Link to="/" className="brand" aria-label="Vault Catalog home">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-text">
              VAULT<em>CATALOG</em>
            </span>
          </Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>
              Games
            </NavLink>
            <NavLink to="/my-pc">My PC</NavLink>
            <NavLink to="/tool">PC Checker</NavLink>
          </nav>
          <form className="header-search" role="search" onSubmit={submit}>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search games…"
              aria-label="Search games"
            />
          </form>
        </div>
      </header>

      <main className="site-main">
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div>
            <div className="brand brand-footer">
              <span className="brand-mark" aria-hidden="true" />
              <span className="brand-text">
                VAULT<em>CATALOG</em>
              </span>
            </div>
            <p className="footer-note">
              A legal PC game catalog. Game data and images come from the Steam store. Store links go to official stores,
              including Steam, Epic Games Store, GOG, Microsoft Store and itch.io when a confirmed page exists. System
              requirements come from Steam, PCGamingWiki, System Requirements Lab and a community source where those list none. Missing specs stay blank; we do not
              estimate them. Hardware scores come from Tom's Hardware game tests (measured) and PassMark benchmarks
              (estimated). All games are sold by their official stores.
            </p>
          </div>
          <div className="footer-links">
            <Link to="/">All games</Link>
            <Link to="/my-pc">My PC</Link>
            <Link to="/tool">PC Checker</Link>
            <a href="https://store.steampowered.com/" target="_blank" rel="noopener noreferrer">
              Steam store ↗
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
