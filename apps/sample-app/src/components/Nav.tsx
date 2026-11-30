import { Link, NavLink } from 'react-router';

const links = [
  { to: '/', label: 'Home' },
  { to: '/products', label: 'Products' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/contact', label: 'Contact' },
  { to: '/search', label: 'Search' },
  { to: '/account', label: 'Account' },
] as const;

export function Nav() {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link className="brand" to="/">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="11" fill="#3a4a9f" />
            <path d="M12 5c2.5 2.6 2.5 6.4 0 9-2.5-2.6-2.5-6.4 0-9Z" fill="#ffffff" />
            <path d="M12 14v5" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          Larkspur Goods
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
      </div>
    </header>
  );
}
