import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { sendContact } from '../lib/api';
import { usePage } from '../lib/page';

type State = 'idle' | 'sending' | 'sent' | 'failed';

export function Contact() {
  usePage('Contact');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [state, setState] = useState<State>('idle');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState('sending');
    try {
      setState((await sendContact({ name, email, message })) ? 'sent' : 'failed');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="split">
      <div>
        <p className="eyebrow">Customer care</p>
        <h1>Contact us</h1>
        <p className="lead">Questions about an order or a product? Send a note and we will get back to you.</p>
        <ul className="info-list">
          <li>
            <strong>Studio hours</strong>
            <span className="muted">Monday to Friday, 9am to 5pm</span>
          </li>
          <li>
            <strong>Replies</strong>
            <span className="muted">Usually within one working day</span>
          </li>
          <li>
            <strong>Visit</strong>
            <span className="muted">12 Kiln Yard, Bristol</span>
          </li>
        </ul>
      </div>
      <div className="panel">
        {state === 'sent' ? (
          <p className="status" role="status">
            Thanks — we will reply soon.
          </p>
        ) : (
          <form className="form form--wide" onSubmit={onSubmit}>
            <Field id="contact-name" label="Name" name="name" value={name} onChange={setName} required autoComplete="name" />
            <Field
              id="contact-email"
              label="Email"
              name="email"
              type="email"
              value={email}
              onChange={setEmail}
              required
              autoComplete="email"
            />
            <Field id="contact-message" label="Message" name="message" value={message} onChange={setMessage} required multiline />
            {state === 'failed' ? (
              <p className="alert" role="alert">
                Something went wrong
              </p>
            ) : null}
            <div className="form-actions">
              <Button type="submit" disabled={state === 'sending'}>
                Send message
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
