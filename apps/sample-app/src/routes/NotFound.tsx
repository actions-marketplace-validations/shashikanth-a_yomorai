import { Link } from 'react-router';
import { usePage } from '../lib/page';

export function NotFound() {
  usePage('Page not found');

  return (
    <div className="not-found">
      <p className="not-found__code" aria-hidden="true">
        404
      </p>
      <h1>Page not found</h1>
      <p className="lead">We could not find the page you were looking for.</p>
      <p>
        <Link className="button button--primary" to="/">
          Back to the home page
        </Link>
      </p>
    </div>
  );
}
