import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '../components/Button';
import { findProduct, formatPrice } from '../data/products';
import { addToCart } from '../lib/api';
import { usePage } from '../lib/page';
import { NotFound } from './NotFound';

type CartState = 'idle' | 'adding' | 'added' | 'failed';

export function ProductDetail() {
  const { id } = useParams();
  const product = findProduct(id);
  if (!product) return <NotFound />;
  return <Detail key={product.id} productId={product.id} />;
}

function Detail({ productId }: { productId: string }) {
  const product = findProduct(productId);
  usePage(product?.name ?? 'Product');
  const [state, setState] = useState<CartState>('idle');

  if (!product) return null;

  async function onAdd() {
    setState('adding');
    try {
      setState((await addToCart(productId)) ? 'added' : 'failed');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="detail">
      <img className="detail__image" src={product.image} alt="" width={400} height={300} />
      <div>
        <p className="muted">
          <Link to="/products">Products</Link> / {product.category}
        </p>
        <h1>{product.name}</h1>
        <p className="detail__price" data-testid="price">
          {formatPrice(product.price)}
        </p>
        <p>{product.description}</p>
        <div className="form-actions">
          <Button onClick={onAdd} disabled={state === 'adding'}>
            Add to cart
          </Button>
          <Link to="/checkout">Go to checkout</Link>
        </div>
        <p className="status" role="status">
          {state === 'added' ? 'Added to cart' : ''}
        </p>
        {state === 'failed' ? (
          <p className="alert" role="alert">
            Could not add to cart
          </p>
        ) : null}
      </div>
    </div>
  );
}
