import { Link } from 'react-router';
import { usePage } from '../lib/page';

const plans = [
  {
    id: 'basic',
    name: 'Basic',
    price: 'Free',
    summary: 'For the occasional order.',
    features: ['Standard delivery in 3 to 5 days', 'Returns within 30 days'],
  },
  {
    id: 'plus',
    name: 'Plus',
    price: '£4 a month',
    summary: 'For people who order most months.',
    features: ['Free next-day delivery', 'Returns within 60 days', 'Early access to new ranges'],
  },
  {
    id: 'home',
    name: 'Home',
    price: '£9 a month',
    summary: 'For furnishing a whole home.',
    features: ['Free next-day delivery', 'Returns within 90 days', 'Free gift wrapping', '10% off every order'],
  },
] as const;

const comparison = [
  { feature: 'Delivery', basic: '3 to 5 days', plus: 'Next day', home: 'Next day' },
  { feature: 'Returns window', basic: '30 days', plus: '60 days', home: '90 days' },
  { feature: 'Gift wrapping', basic: '£3 an item', plus: '£3 an item', home: 'Included' },
  { feature: 'Member discount', basic: 'None', plus: 'None', home: '10%' },
  { feature: 'Early access', basic: 'No', plus: 'Yes', home: 'Yes' },
] as const;

export function Pricing() {
  usePage('Pricing');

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
      <div className="page-head">
        <p className="eyebrow">The Larkspur Club</p>
        <h1>Membership pricing</h1>
        <p className="lead">Shop without a membership, or join the Larkspur Club for faster delivery and longer returns.</p>
      </div>
      <div className="plan-grid">
        {plans.map((plan) => (
          <section
            className={plan.id === 'plus' ? 'plan-card plan-card--featured' : 'plan-card'}
            key={plan.id}
            aria-labelledby={`plan-${plan.id}`}
            data-plan={plan.id}
          >
            {plan.id === 'plus' ? <p className="plan-card__badge">Most popular</p> : null}
            <h2 id={`plan-${plan.id}`}>{plan.name}</h2>
            <p className="plan-card__price">{plan.price}</p>
            <p className="muted">{plan.summary}</p>
            <ul>
              {plan.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
            <Link className="button button--primary" to="/contact">
              Choose {plan.name}
            </Link>
          </section>
        ))}
      </div>
      <div className="illustrations">
        <img src="/images/pricing-delivery.svg" alt="A wrapped parcel waiting on a doorstep" width={480} height={270} />
        <img src="/images/pricing-gift.svg" alt="A gift box tied with ribbon beside a potted plant" width={480} height={270} />
      </div>
      <table className="comparison-table">
        <caption>Compare what each plan includes</caption>
        <thead>
          <tr>
            <th scope="col">Feature</th>
            <th scope="col">Basic</th>
            <th scope="col">Plus</th>
            <th scope="col">Home</th>
          </tr>
        </thead>
        <tbody>
          {comparison.map((row) => (
            <tr key={row.feature}>
              <th scope="row">{row.feature}</th>
              <td>{row.basic}</td>
              <td>{row.plus}</td>
              <td>{row.home}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
