import { Link } from 'react-router';
import type { Product } from '../data/products';
import { formatPrice } from '../data/products';

export interface ProductCardProps {
  product: Product;
  headingLevel?: 2 | 3;
}

export function ProductCard({ product, headingLevel = 2 }: ProductCardProps) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <article className="product-card" data-product-id={product.id}>
      <img className="product-card__image" src={product.image} alt="" width={400} height={300} />
      <div className="product-card__body">
        <Heading className="product-card__title">
          <Link to={`/products/${product.id}`}>{product.name}</Link>
        </Heading>
        <p className="product-card__meta">{product.category}</p>
        <p className="product-card__price">{formatPrice(product.price)}</p>
      </div>
    </article>
  );
}
