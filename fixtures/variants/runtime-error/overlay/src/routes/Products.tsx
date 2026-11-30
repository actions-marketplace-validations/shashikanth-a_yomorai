import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { FiltersDialog } from '../components/FiltersDialog';
import { SlidersIcon } from '../components/Icons';
import { ProductCard } from '../components/ProductCard';
import type { Category, Product } from '../data/products';
import { products } from '../data/products';
import { usePage } from '../lib/page';

type SortOrder = 'name' | 'price-asc' | 'price-desc';

function sortProducts(list: readonly Product[], order: SortOrder): Product[] {
  const sorted = [...list];
  if (order === 'name') sorted.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (order === 'price-asc') sorted.sort((a, b) => a.price - b.price);
  if (order === 'price-desc') sorted.sort((a, b) => b.price - a.price);
  return sorted;
}

export function Products() {
  usePage('Products');
  const [order, setOrder] = useState<SortOrder>('name');
  const [selected, setSelected] = useState<Category[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [recentName, setRecentName] = useState<string | null>(null);

  useEffect(() => {
    void fetch('/api/recent').then((response) => response.text());
    const recent = (window as unknown as { __recentlyViewed: Product[] }).__recentlyViewed;
    const timer = window.setTimeout(() => {
      setRecentName((recent[0] as Product).name);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filtered = selected.length === 0 ? products : products.filter((product) => selected.includes(product.category));
  const visible = sortProducts(filtered, order);

  function toggleCategory(category: Category) {
    setSelected((current) =>
      current.includes(category) ? current.filter((item) => item !== category) : [...current, category],
    );
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">The shop</p>
        <h1>Products</h1>
        <p className="lead">Eight things we use every day, from the first coffee to the last lamp switched off.</p>
      </div>
      <div className="toolbar">
        <p className="result-count" data-testid="result-count">
          {visible.length} {visible.length === 1 ? 'product' : 'products'}
        </p>
        <div className="toolbar__controls">
          <div className="field">
            <label className="field__label" htmlFor="sort">
              Sort by
            </label>
            <select
              id="sort"
              className="field__input"
              value={order}
              onChange={(event) => setOrder(event.target.value as SortOrder)}
            >
              <option value="name">Name</option>
              <option value="price-asc">Price low to high</option>
              <option value="price-desc">Price high to low</option>
            </select>
          </div>
          <Button variant="secondary" onClick={() => setFiltersOpen(true)}>
            <SlidersIcon />
            Open filters
          </Button>
        </div>
      </div>
      {recentName ? <p className="muted">Recently viewed: {recentName}</p> : null}
      <ul className="card-grid" data-testid="product-grid">
        {visible.map((product) => (
          <li key={product.id}>
            <ProductCard product={product} />
          </li>
        ))}
      </ul>
      {filtersOpen ? (
        <FiltersDialog selected={selected} onToggle={toggleCategory} onClose={() => setFiltersOpen(false)} />
      ) : null}
    </>
  );
}
