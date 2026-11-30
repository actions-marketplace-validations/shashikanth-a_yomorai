import type { Cart } from '../lib/api';
import { formatPrice } from '../data/products';

export interface OrderSummaryProps {
  cart: Cart | null;
}

export function OrderSummary({ cart }: OrderSummaryProps) {
  return (
    <section className="order-summary" aria-labelledby="order-summary-title">
      <h2 id="order-summary-title">Order summary</h2>
      {cart ? (
        <>
          <ul>
            {cart.items.map((item) => (
              <li key={item.id}>
                <span>
                  {item.name} × {item.quantity}
                </span>
                <span>{formatPrice(item.price * item.quantity)}</span>
              </li>
            ))}
          </ul>
          <p className="order-summary__total">
            <span>Total</span>
            <span data-testid="order-total">{formatPrice(cart.total)}</span>
          </p>
        </>
      ) : (
        <p className="muted">Loading your basket…</p>
      )}
    </section>
  );
}
