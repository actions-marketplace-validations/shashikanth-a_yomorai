import { Link } from 'react-router';
import { LeafIcon, Perks, ReturnIcon, TruckIcon } from '../components/Icons';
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
        <div className="hero__copy">
          <p className="eyebrow">The autumn edit</p>
          <h1 id="hero-title">
            Homeware made to be <em>used every day</em>
          </h1>
          <p className="lead">
            Larkspur Goods is a small shop for well-made things: mugs that fit the hand, linen that softens with
            age, and lamps that make a room feel calm.
          </p>
          <div className="hero__actions">
            <Link className="button button--primary" to="/products">
              Shop all products
            </Link>
            <Link className="text-link" to="/pricing">
              Join the Larkspur Club
            </Link>
          </div>
          <Perks />
        </div>
        <figure className="hero__media">
          <img
            className="hero__image"
            src="/images/hero-still-life.svg"
            alt="A speckled stoneware mug and bowl, a lit beeswax candle and a brass lamp on an oak table, with larkspur in a green vase"
            width={1000}
            height={1000}
          />
          <figcaption className="hero__caption">
            <span className="muted">Pictured</span>
            <strong>Stoneware Mug</strong>
            <span>Hand-glazed in Stoke-on-Trent</span>
          </figcaption>
        </figure>
      </section>
      <section className="section" aria-labelledby="featured-title">
        <div className="section-head">
          <h2 id="featured-title" className="section-heading">
            Featured this season
          </h2>
          <Link className="text-link" to="/products">
            View all products
          </Link>
        </div>
        <ul className="card-grid">
          {featured.map((product) => (
            <li key={product.id}>
              <ProductCard product={product} headingLevel={3} />
            </li>
          ))}
        </ul>
      </section>
      <section className="section" aria-labelledby="values-title">
        <div className="section-head">
          <h2 id="values-title" className="section-heading">
            Small batches, <em>long lives</em>
          </h2>
        </div>
        <ul className="values">
          <li>
            <span className="values__icon">
              <LeafIcon size={20} />
            </span>
            <h3>Made by hand</h3>
            <p>Every piece comes from a small workshop we know by name, in runs of a few hundred at most.</p>
          </li>
          <li>
            <span className="values__icon">
              <TruckIcon size={20} />
            </span>
            <h3>Packed without plastic</h3>
            <p>Recycled card and paper tape, and free delivery on every order over £40.</p>
          </li>
          <li>
            <span className="values__icon">
              <ReturnIcon size={20} />
            </span>
            <h3>Easy to send back</h3>
            <p>Changed your mind? Return anything unused within 30 days for a full refund.</p>
          </li>
        </ul>
      </section>
      <section className="club" aria-labelledby="club-title">
        <div>
          <p className="eyebrow">Membership</p>
          <h2 id="club-title">
            The Larkspur Club, <em>from £4 a month</em>
          </h2>
          <p>Free next-day delivery, longer returns and first look at every new range.</p>
        </div>
        <Link className="button button--primary" to="/pricing">
          Compare plans
        </Link>
      </section>
    </>
  );
}
