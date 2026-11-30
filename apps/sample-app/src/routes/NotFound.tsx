import { Link } from 'react-router';
import { usePage } from '../lib/page';

export function NotFound() {
  usePage('Page not found');

  return (
    <>
      <h1>Page not found</h1>
      <p className="lead">We could not find the page you were looking for.</p>
      <p>
        <Link to="/">Back to the home page</Link>
      </p>
    </>
  );
}
