import type { Cart } from '../lib/api';
import { findProduct, formatPrice } from '../data/products';

export interface OrderSummaryProps {
  cart: Cart | null;
}

export function OrderSummary({ cart }: OrderSummaryProps) {
  const count = cart ? cart.items.reduce((sum, item) => sum + item.quantity, 0) : 0;
  return (
    <section className="order-summary" aria-labelledby="order-summary-title">
      <div className="order-summary__head">
        <h2 id="order-summary-title">Order summary</h2>
        {cart ? (
          <p className="order-summary__count">
            {count} {count === 1 ? 'item' : 'items'}
          </p>
        ) : null}
      </div>
      {cart ? (
        <>
          <ul>
            {cart.items.map((item) => {
              const product = findProduct(item.id);
              return (
                <li className="order-line" key={item.id}>
                  <span className="order-line__thumb">
                    {product ? <img src={product.image} alt="" width={64} height={64} /> : null}
                    <span className="order-line__qty" aria-hidden="true">
                      {item.quantity}
                    </span>
                  </span>
                  <span>
                    <span className="order-line__name">
                      {item.name} × {item.quantity}
                    </span>
                    <span className="order-line__detail">
                      {product ? `${product.category} · ` : ''}
                      {formatPrice(item.price)} each
                    </span>
                  </span>
                  <span className="order-line__price">{formatPrice(item.price * item.quantity)}</span>
                </li>
              );
            })}
          </ul>
          <dl className="order-summary__breakdown">
            <div>
              <dt>Subtotal</dt>
              <dd>{formatPrice(cart.total)}</dd>
            </div>
            <div>
              <dt>Delivery</dt>
              <dd>Free</dd>
            </div>
          </dl>
          <p className="order-summary__total">
            <span>Total</span>
            <span data-testid="order-total">{formatPrice(cart.total)}</span>
          </p>
          <p className="order-summary__note">Includes VAT. Free returns within 30 days.</p>
        </>
      ) : (
        <p className="muted">Loading your basket…</p>
      )}
    </section>
  );
}
