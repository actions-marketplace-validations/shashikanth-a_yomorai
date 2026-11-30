import { useSearchParams } from 'react-router';
import { Button } from '../components/Button';
import { ProductCard } from '../components/ProductCard';
import { products } from '../data/products';
import { usePage } from '../lib/page';

export function Search() {
  usePage('Search');
  const [params] = useSearchParams();
  const query = (params.get('q') ?? '').trim();
  const needle = query.toLowerCase();
  const results =
    needle === ''
      ? []
      : products.filter(
          (product) =>
            product.name.toLowerCase().includes(needle) || product.category.toLowerCase().includes(needle),
        );

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Find something</p>
        <h1>Search</h1>
      </div>
      <form className="search-form" role="search" method="get" action="/search">
        <div className="field">
          <label className="field__label" htmlFor="search-q">
            Search products
          </label>
          <input id="search-q" className="field__input" type="search" name="q" defaultValue={query} />
        </div>
        <Button type="submit">Search</Button>
      </form>
      {query === '' ? (
        <p className="muted">Type a product name or category to search.</p>
      ) : results.length === 0 ? (
        <p data-testid="no-results">No results</p>
      ) : (
        <>
          <h2 className="result-heading">
            {results.length} {results.length === 1 ? 'result' : 'results'} for “{query}”
          </h2>
          <ul className="card-grid" data-testid="search-results">
            {results.map((product) => (
              <li key={product.id}>
                <ProductCard product={product} headingLevel={3} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
