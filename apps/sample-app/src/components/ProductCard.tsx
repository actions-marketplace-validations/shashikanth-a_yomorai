import { Link } from 'react-router';
import type { Product } from '../data/products';
import { formatPrice } from '../data/products';
import { Rating } from './Rating';

export interface ProductCardProps {
  product: Product;
  headingLevel?: 2 | 3;
}

export function ProductCard({ product, headingLevel = 2 }: ProductCardProps) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <article className="product-card" data-product-id={product.id}>
      <div className="product-card__media">
        <img className="product-card__image" src={product.image} alt="" width={400} height={400} />
        {product.badge ? <span className="product-card__badge">{product.badge}</span> : null}
      </div>
      <div className="product-card__body">
        <p className="product-card__meta">{product.category}</p>
        <Heading className="product-card__title">
          <Link to={`/products/${product.id}`}>{product.name}</Link>
        </Heading>
        <div className="product-card__row">
          <Rating rating={product.rating} reviews={product.reviews} />
          <p className="product-card__price">{formatPrice(product.price)}</p>
        </div>
      </div>
    </article>
  );
}
