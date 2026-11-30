import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { login } from '../lib/api';
import { usePage } from '../lib/page';

export function Login() {
  usePage('Sign in');
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFailed(false);
    let ok = false;
    try {
      ok = await login(email, password);
    } catch {
      ok = false;
    }
    setSubmitting(false);
    if (ok) await navigate('/account');
    else setFailed(true);
  }

  return (
    <div className="narrow panel">
      <p className="eyebrow">Your account</p>
      <h1>Sign in</h1>
      <p className="muted">Track orders, manage your membership and check out faster.</p>
      <form className="form" onSubmit={onSubmit}>
        <Field
          id="login-email"
          label="Email"
          name="email"
          type="email"
          value={email}
          onChange={setEmail}
          required
          autoComplete="username"
        />
        <Field
          id="login-password"
          label="Password"
          name="password"
          type="password"
          value={password}
          onChange={setPassword}
          required
          autoComplete="current-password"
        />
        {failed ? (
          <p className="alert" role="alert">
            Invalid email or password
          </p>
        ) : null}
        <div className="form-actions">
          <Button type="submit" disabled={submitting}>
            Sign in
          </Button>
          <Link to="/contact">Trouble signing in?</Link>
        </div>
      </form>
    </div>
  );
}
