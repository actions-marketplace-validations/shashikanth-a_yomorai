import type { ReactElement } from 'react';
import { Account } from './routes/Account';
import { CaptchaLogin } from './routes/CaptchaLogin';
import { Checkout } from './routes/Checkout';
import { Contact } from './routes/Contact';
import { Home } from './routes/Home';
import { Login } from './routes/Login';
import { Mfa } from './routes/Mfa';
import { NotFound } from './routes/NotFound';
import { Pricing } from './routes/Pricing';
import { ProductDetail } from './routes/ProductDetail';
import { Products } from './routes/Products';
import { Search } from './routes/Search';

export interface AppRoute {
  path: string;
  element: ReactElement;
}

/** The single route table for the storefront. */
export const routes: AppRoute[] = [
  { path: '/', element: <Home /> },
  { path: '/products', element: <Products /> },
  { path: '/products/:id', element: <ProductDetail /> },
  { path: '/checkout', element: <Checkout /> },
  { path: '/contact', element: <Contact /> },
  { path: '/search', element: <Search /> },
  { path: '/login', element: <Login /> },
  { path: '/account', element: <Account /> },
  { path: '/account/mfa', element: <Mfa /> },
  { path: '/captcha-login', element: <CaptchaLogin /> },
  { path: '/pricing', element: <Pricing /> },
  { path: '*', element: <NotFound /> },
];
