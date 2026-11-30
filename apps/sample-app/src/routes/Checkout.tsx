import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { CheckIcon, LockIcon, TruckIcon } from '../components/Icons';
import { OrderSummary } from '../components/OrderSummary';
import type { Cart } from '../lib/api';
import { getCart, placeOrder } from '../lib/api';
import { usePage } from '../lib/page';

interface Errors {
  name?: string;
  email?: string;
  address?: string;
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(name: string, email: string, address: string): Errors {
  const errors: Errors = {};
  if (name.trim() === '') errors.name = 'Enter your full name';
  if (email.trim() === '') errors.email = 'Enter your email address';
  else if (!emailPattern.test(email.trim())) errors.email = 'Enter a valid email address';
  if (address.trim() === '') errors.address = 'Enter your delivery address';
  return errors;
}

export function Checkout() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartSettled, setCartSettled] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [orderId, setOrderId] = useState<string | null>(null);

  usePage('Checkout', cartSettled);

  useEffect(() => {
    let active = true;
    getCart()
      .then((result) => {
        if (active) setCart(result);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setCartSettled(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate(name, email, address);
    setErrors(found);
    setFailed(false);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      const result = await placeOrder({ name, email, address });
      if (result.ok && result.id) setOrderId(result.id);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  }

  if (orderId) {
    return (
      <div className="confirmation">
        <span className="confirmation__icon">
          <CheckIcon size={28} />
        </span>
        <h1>Order confirmed</h1>
        <p className="lead">
          Thank you. Your order reference is <strong data-testid="order-id">{orderId}</strong>.
        </p>
        <p>A receipt is on its way to your inbox, and we will email again when your parcel leaves the studio.</p>
        <p>
          <Link className="button button--primary" to="/products">
            Continue shopping
          </Link>
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="checkout-head">
        <div>
          <p className="eyebrow">Secure checkout</p>
          <h1>Checkout</h1>
        </div>
        <ol className="steps" aria-label="Checkout progress">
          <li className="steps__done">
            <span className="steps__dot" aria-hidden="true">
              <CheckIcon size={12} />
            </span>
            Basket
          </li>
          <li aria-current="step">
            <span className="steps__dot" aria-hidden="true">
              2
            </span>
            Details
          </li>
          <li>
            <span className="steps__dot" aria-hidden="true">
              3
            </span>
            Confirmation
          </li>
        </ol>
      </div>
      <div className="checkout-layout">
        <section className="panel checkout-panel" aria-labelledby="delivery-title">
          <h2 id="delivery-title">Delivery details</h2>
          <p className="checkout-panel__intro">We will send your receipt and tracking link to this email.</p>
          <form className="form checkout-form" noValidate onSubmit={onSubmit}>
            <div className="field-row">
              <Field
                id="checkout-name"
                label="Full name"
                name="name"
                value={name}
                onChange={setName}
                required
                autoComplete="name"
                error={errors.name}
              />
              <Field
                id="checkout-email"
                label="Email"
                name="email"
                type="email"
                value={email}
                onChange={setEmail}
                required
                autoComplete="email"
                error={errors.email}
              />
            </div>
            <Field
              id="checkout-address"
              label="Address"
              name="address"
              value={address}
              onChange={setAddress}
              required
              multiline
              autoComplete="street-address"
              error={errors.address}
            />
            {failed ? (
              <p className="alert" role="alert">
                Something went wrong
              </p>
            ) : null}
            <div className="form-actions">
              <Button type="submit" disabled={submitting}>
                Place order
              </Button>
              <p className="secure-note">
                <LockIcon size={16} /> Pay on delivery. No card needed today.
              </p>
            </div>
            <p className="promo-banner">
              <TruckIcon size={16} /> Free delivery on orders over £40.
            </p>
          </form>
        </section>
        <OrderSummary cart={cart} />
      </div>
    </>
  );
}
