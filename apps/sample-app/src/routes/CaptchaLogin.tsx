import { useState } from 'react';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { usePage } from '../lib/page';

export function CaptchaLogin() {
  usePage('Sign in with verification');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  return (
    <div className="narrow panel">
      <p className="eyebrow">Your account</p>
      <h1>Sign in with verification</h1>
      <form className="form" onSubmit={(event) => event.preventDefault()}>
        <Field
          id="captcha-email"
          label="Email"
          name="email"
          type="email"
          value={email}
          onChange={setEmail}
          required
          autoComplete="username"
        />
        <Field
          id="captcha-password"
          label="Password"
          name="password"
          type="password"
          value={password}
          onChange={setPassword}
          required
          autoComplete="current-password"
        />
        <iframe className="captcha-frame" title="reCAPTCHA" src="/__captcha/recaptcha/api2/anchor" />
        <div className="form-actions">
          <Button type="submit" disabled>
            Sign in
          </Button>
        </div>
        <p className="muted">Sign-in stays unavailable until the challenge above is completed.</p>
      </form>
    </div>
  );
}
