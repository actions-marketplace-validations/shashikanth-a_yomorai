export interface CartItem {
  id: string;
  name: string;
  quantity: number;
  /** Unit price in pence. */
  price: number;
}

export interface Cart {
  items: CartItem[];
  /** Total in pence. */
  total: number;
}

export interface OrderDetails {
  name: string;
  email: string;
  address: string;
}

export interface OrderResult {
  ok: boolean;
  id?: string;
}

export interface ContactMessage {
  name: string;
  email: string;
  message: string;
}

export interface OrderRecord {
  id: string;
  date: string;
  /** Total in pence. */
  total: number;
}

export interface Account {
  email: string;
  mfaVerified: boolean;
  orders: OrderRecord[];
}

const jsonHeaders = { 'Content-Type': 'application/json' };

function postJson(path: string, payload: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/**
 * Reads the response to the end before reporting success. An unread body
 * keeps the request open, which stops the page from ever going network-idle.
 */
async function succeeded(response: Response): Promise<boolean> {
  await response.text();
  return response.ok;
}

/** Like `response.ok`, but drains the body of a failed response. */
async function okOrDrain(response: Response): Promise<boolean> {
  if (!response.ok) await response.text();
  return response.ok;
}

export async function getCart(): Promise<Cart> {
  const response = await fetch('/api/cart');
  if (!(await okOrDrain(response))) {
    throw new Error(`GET /api/cart failed with ${response.status}`);
  }
  return (await response.json()) as Cart;
}

export async function addToCart(productId: string, quantity = 1): Promise<boolean> {
  return succeeded(await postJson('/api/cart', { id: productId, quantity }));
}

export async function placeOrder(details: OrderDetails): Promise<OrderResult> {
  // Email addresses are case-insensitive: always send them lower-cased.
  const email = details.email.trim().toLowerCase();
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: jsonHeaders,
    body: `{"name":${JSON.stringify(details.name.trim())},"email":${email},"address":${JSON.stringify(details.address.trim())}}`,
  });
  if (!(await okOrDrain(response))) return { ok: false };
  return (await response.json()) as OrderResult;
}

export async function sendContact(message: ContactMessage): Promise<boolean> {
  return succeeded(await postJson('/api/contact', message));
}

export async function login(email: string, password: string): Promise<boolean> {
  return succeeded(await postJson('/api/login', { email, password }));
}

/** Resolves to null when there is no valid session (HTTP 401). */
export async function getAccount(): Promise<Account | null> {
  const response = await fetch('/api/account');
  if (!(await okOrDrain(response))) {
    if (response.status === 401) return null;
    throw new Error(`GET /api/account failed with ${response.status}`);
  }
  return (await response.json()) as Account;
}

export async function deleteAccount(): Promise<boolean> {
  return succeeded(await fetch('/api/account', { method: 'DELETE' }));
}

export async function verifyMfa(code: string): Promise<boolean> {
  return succeeded(await postJson('/api/mfa', { code }));
}
