import { Link } from 'react-router';
import { ProductCard } from '../components/ProductCard';
import { products } from '../data/products';
import { usePage } from '../lib/page';

export function Home() {
  usePage('Home');
  const featured = products.filter((product) => product.featured);

  return (
    <>
      <img
        className="seasonal-banner"
        src="/images/seasonal-banner.png"
        alt="Winter collection: warm light for long evenings"
        width={1200}
        height={420}
        style={{ marginBottom: 24, borderRadius: 8 }}
      />
      <section className="hero" aria-labelledby="hero-title">
        <h1 id="hero-title">Homeware made to be used every day</h1>
        <p className="lead">
          Larkspur Goods is a small shop for well-made things: mugs that fit the hand, linen that softens with
          age, and lamps that make a room feel calm.
        </p>
        <Link className="button button--primary" to="/products">
          Shop all products
        </Link>
      </section>
      <section aria-labelledby="featured-title">
        <h2 id="featured-title" className="section-heading">
          Featured this season
        </h2>
        <ul className="card-grid">
          {featured.map((product) => (
            <li key={product.id}>
              <ProductCard product={product} headingLevel={3} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
