import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useCart } from '../hooks/CartContext';

const NAV_ITEMS = [
  { key: 'dashboard', path: '/dashboard', label: 'Dashboard' },
  { key: 'restaurants', path: '/restaurants', label: 'Restaurants' },
  { key: 'cart', path: '/cart', label: 'Cart', hasCount: true },
  { key: 'tracking', path: '/tracking', label: 'My orders' },
  { key: 'profile', path: '/profile', label: 'Profile & settings' },
];

/**
 * Shared Twiggy Genie website shell with fixed always-visible desktop sidebar,
 * original Twiggy Genie emblem logo, responsive mobile drawer, and live cart badge.
 */
function AppLayout({ activeNav, title, children }) {
  const { user, logout } = useAuth();
  const { itemCount } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const displayName = user?.name || 'Guest';
  const avatarLetter = displayName.charAt(0).toUpperCase();

  return (
    <div className="app">
      <aside className={`side${menuOpen ? ' open' : ''}`} aria-label="Sidebar">
        <div>
          <Link className="logo" to="/dashboard">
            <img className="logo-img" src="/logo.svg" alt="Twiggy Genie logo" width="42" height="42" />
            <span>
              <b>Twiggy Genie</b>
              <small>AI FOOD ASSISTANT</small>
            </span>
          </Link>
          <nav aria-label="Main">
            {NAV_ITEMS.map((item) => {
              const isActive = item.key === activeNav;
              return (
                <Link
                  key={item.key}
                  className={`nav${isActive ? ' on' : ''}`}
                  to={item.path}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span>{item.label}</span>
                  {item.hasCount && itemCount > 0 && <i className="cnt">{itemCount}</i>}
                </Link>
              );
            })}
          </nav>
        </div>

        <div>
          <div className="tip">
            <b>✦ Order smarter with Genie</b>
            Real kitchens, live allergen guards &amp; one-click MCP ordering.
          </div>
          <div className="me">
            <span className="av">{avatarLetter}</span>
            <span>
              <b>{displayName}</b>
              <button type="button" onClick={handleSignOut}>
                Sign out
              </button>
            </span>
          </div>
        </div>
      </aside>

      <div className="main" onClick={() => menuOpen && setMenuOpen(false)}>
        <header className="top">
          <button
            type="button"
            className="burger"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
          >
            ☰
          </button>
          <div className="crumb">
            Twiggy Genie › <b>{title}</b>
          </div>
          <div className="acts">
            <Link className="btn p sm" to="/cart">
              Cart · <span>{itemCount}</span>
            </Link>
          </div>
        </header>

        <main className="body">{children}</main>
      </div>
    </div>
  );
}

export default AppLayout;
