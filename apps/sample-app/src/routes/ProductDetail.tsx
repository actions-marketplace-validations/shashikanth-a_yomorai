import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '../components/Button';
import { Perks } from '../components/Icons';
import { Rating } from '../components/Rating';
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
      <div className="detail__media">
        <img
          className="detail__image"
          src={product.image}
          alt={`${product.name}: ${product.description}`}
          width={800}
          height={800}
        />
      </div>
      <div className="detail__info">
        <p className="breadcrumb">
          <Link to="/products">Products</Link>
          <span aria-hidden="true">/</span>
          <span>{product.category}</span>
        </p>
        <h1>{product.name}</h1>
        <Rating rating={product.rating} reviews={product.reviews} long />
        <p className="detail__price" data-testid="price">
          {formatPrice(product.price)}
        </p>
        <p className="detail__description">{product.description}</p>
        <ul className="facts">
          {product.facts.map(([label, value]) => (
            <li key={label}>
              <strong>{label}</strong>
              {value}
            </li>
          ))}
        </ul>
        <div className="form-actions">
          <Button onClick={onAdd} disabled={state === 'adding'}>
            Add to cart
          </Button>
          <Link className="button button--secondary" to="/checkout">
            Go to checkout
          </Link>
        </div>
        <p className="status" role="status">
          {state === 'added' ? 'Added to cart' : ''}
        </p>
        {state === 'failed' ? (
          <p className="alert" role="alert">
            Could not add to cart
          </p>
        ) : null}
        <Perks />
      </div>
    </div>
  );
}
