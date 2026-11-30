import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '../components/Button';
import { formatPrice } from '../data/products';
import type { Account as AccountData } from '../lib/api';
import { deleteAccount, getAccount } from '../lib/api';
import { usePage } from '../lib/page';

export function Account() {
  const navigate = useNavigate();
  const [account, setAccount] = useState<AccountData | null>(null);
  const [failed, setFailed] = useState(false);
  const [deleted, setDeleted] = useState(false);

  usePage('Your account', account !== null || failed);

  useEffect(() => {
    let active = true;
    getAccount()
      .then((result) => {
        if (!active) return;
        if (result === null) void navigate('/login', { replace: true });
        else setAccount(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  async function onDelete() {
    try {
      if (await deleteAccount()) setDeleted(true);
      else setFailed(true);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Larkspur Goods</p>
        <h1>Your account</h1>
      </div>
      {failed ? (
        <p className="alert" role="alert">
          Something went wrong
        </p>
      ) : null}
      {deleted ? (
        <p className="status" role="status">
          Your account has been deleted.
        </p>
      ) : account ? (
        <div className="account-panel">
          <div id="account" className="panel">
            <p>Signed in as {account.email}</p>
            <p className="muted">
              Two-step verification: {account.mfaVerified ? 'verified' : 'not verified'}.{' '}
              <Link to="/account/mfa">Verify now</Link>
            </p>
          </div>
          <section className="panel" aria-labelledby="orders-title">
            <h2 id="orders-title">Order history</h2>
            <ul className="order-history">
              {account.orders.map((order) => (
                <li key={order.id}>
                  <span>
                    {order.id} · <time dateTime={order.date}>{order.date}</time>
                  </span>
                  <span>{formatPrice(order.total)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel" aria-labelledby="close-title">
            <h2 id="close-title">Close account</h2>
            <p className="muted">This permanently removes your account and order history.</p>
            <Button variant="danger" onClick={onDelete}>
              Delete account
            </Button>
          </section>
        </div>
      ) : failed ? null : (
        <p className="muted">Loading your account…</p>
      )}
    </>
  );
}
