import { Link, NavLink } from 'react-router';
import { LogoMark } from './Logo';

const links = [
  { to: '/', label: 'Home' },
  { to: '/products', label: 'Products' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/contact', label: 'Contact' },
  { to: '/search', label: 'Search' },
  { to: '/account', label: 'Account' },
] as const;

/** The basket on the local server is fixed: two mugs and a throw. */
const BASKET_ITEMS = 3;

export function Nav() {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link className="brand" to="/">
          <LogoMark />
          <span className="brand__name">Larkspur</span> <span className="brand__sub">Goods</span>
        </Link>
        <nav className="site-nav" aria-label="Primary">
          <ul>
            {links.map((link) => (
              <li key={link.to}>
                <NavLink to={link.to} end={link.to === '/'}>
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <Link className="basket-link" to="/checkout">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M5 8h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9L5 8Zm4 0V6.5a3 3 0 0 1 6 0V8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
          Basket
          <span className="basket-link__count">
            {BASKET_ITEMS}
            <span className="visually-hidden"> items</span>
          </span>
        </Link>
      </div>
    </header>
  );
}
