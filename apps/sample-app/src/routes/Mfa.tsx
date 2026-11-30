import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { verifyMfa } from '../lib/api';
import { usePage } from '../lib/page';

type State = 'idle' | 'checking' | 'verified' | 'rejected';

export function Mfa() {
  usePage('Two-step verification');
  const [code, setCode] = useState('');
  const [state, setState] = useState<State>('idle');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState('checking');
    try {
      setState((await verifyMfa(code.trim())) ? 'verified' : 'rejected');
    } catch {
      setState('rejected');
    }
  }

  return (
    <div className="narrow panel">
      <p className="eyebrow">Security</p>
      <h1>Two-step verification</h1>
      <p className="muted">Enter the 6-digit code from your authenticator app.</p>
      {state === 'verified' ? (
        <p className="status" role="status" id="mfa-ok">
          Verified
        </p>
      ) : (
        <form className="form" onSubmit={onSubmit}>
          <Field
            id="mfa-code"
            label="Verification code"
            name="code"
            value={code}
            onChange={setCode}
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            hint="Six digits, no spaces."
          />
          {state === 'rejected' ? (
            <p className="alert" role="alert">
              That code is not correct
            </p>
          ) : null}
          <div className="form-actions">
            <Button type="submit" disabled={state === 'checking'}>
              Verify
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
