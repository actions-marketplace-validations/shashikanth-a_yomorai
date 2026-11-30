import { useEffect, useState } from 'react';
import { Link } from 'react-router';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatClock(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function Footer() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <p>Larkspur Goods — everyday homeware, made to last.</p>
        <nav aria-label="Footer">
          <ul>
            <li>
              <Link to="/checkout">Checkout</Link>
            </li>
            <li>
              <Link to="/login">Sign in</Link>
            </li>
          </ul>
        </nav>
        <p>
          Shop time{' '}
          <time data-testid="now" dateTime={now.toISOString()}>
            {formatClock(now)}
          </time>
        </p>
      </div>
    </footer>
  );
}
