import { describe, expect, it } from 'vitest';
import { RoutesConfig } from '@yomorai/schemas';
import type { RoutesConfigValue } from './routes.ts';
import { discoverRoutes, matchRoutePath, routesFromSitemap } from './routes.ts';

const config = (input: Record<string, unknown> = {}): RoutesConfigValue => RoutesConfig.parse(input);
const summary = (routes: ReturnType<typeof discoverRoutes>): string[] => routes.map((r) => `${r.path} -> ${r.file}`);

describe('file-system route conventions', () => {
  it('[INTENT-005] discovers Next.js app router pages with groups, params, catch-alls and layouts', () => {
    const files = {
      'package.json': '{"dependencies":{"next":"15.0.0","react":"19.0.0"}}',
      'app/layout.tsx': `import './globals.css';\nexport default function Root({ children }) { return children; }`,
      'app/globals.css': 'body { margin: 0 }',
      'app/page.tsx': 'export default function Home() { return null; }',
      'app/(marketing)/pricing/page.tsx': 'export default function Pricing() { return null; }',
      'app/(marketing)/layout.tsx': 'export default function M({ children }) { return children; }',
      'app/products/[id]/page.tsx': 'export default function Product() { return null; }',
      'app/docs/[...slug]/page.tsx': 'export default function Docs() { return null; }',
      'app/shop/[[...filters]]/page.jsx': 'export default function Shop() { return null; }',
      'app/@modal/(.)photo/[id]/page.tsx': 'export default function Intercepted() { return null; }',
      'app/dashboard/@stats/page.tsx': 'export default function Stats() { return null; }',
      'app/dashboard/page.tsx': 'export default function Dashboard() { return null; }',
      'app/_internal/page.tsx': 'export default function Hidden() { return null; }',
      'app/api/users/route.ts': 'export function GET() {}',
      'app/products/[id]/loading.tsx': 'export default function Loading() { return null; }',
      'components/page.tsx': 'export default function NotAPage() { return null; }',
    };
    const routes = discoverRoutes(files, config());
    expect(summary(routes)).toEqual([
      '/ -> app/page.tsx',
      '/dashboard -> app/dashboard/page.tsx',
      '/docs/* -> app/docs/[...slug]/page.tsx',
      '/pricing -> app/(marketing)/pricing/page.tsx',
      '/products/:id -> app/products/[id]/page.tsx',
      '/shop/* -> app/shop/[[...filters]]/page.jsx',
    ]);
    expect(routes.every((r) => r.source === 'filesystem')).toBe(true);
    expect(routes.find((r) => r.path === '/products/:id')).toMatchObject({ dynamic: true, via: ['app/layout.tsx', 'app/products/[id]/loading.tsx'] });
    expect(routes.find((r) => r.path === '/pricing')?.via).toEqual(['app/layout.tsx', 'app/(marketing)/layout.tsx']);
    // The parallel slot renders at the same URL as the page next to it.
    expect(routes.find((r) => r.path === '/dashboard')?.via).toContain('app/dashboard/@stats/page.tsx');
    expect(routes.find((r) => r.path === '/')?.dynamic).toBe(false);
  });

  it('[INTENT-005] discovers Next.js pages router pages and skips _app, _document and api', () => {
    const routes = discoverRoutes(
      {
        'src/pages/_app.tsx': 'export default function App() { return null; }',
        'src/pages/_document.tsx': 'export default function Doc() { return null; }',
        'src/pages/index.tsx': 'export default function Home() { return null; }',
        'src/pages/about.tsx': 'export default function About() { return null; }',
        'src/pages/blog/index.tsx': 'export default function Blog() { return null; }',
        'src/pages/blog/[slug].tsx': 'export default function Post() { return null; }',
        'src/pages/api/hello.ts': 'export default function handler() {}',
        'src/pages/styles.css': '.a { color: red }',
        'next.config.mjs': 'export default {};',
      },
      config(),
    );
    expect(summary(routes)).toEqual(['/ -> src/pages/index.tsx', '/about -> src/pages/about.tsx', '/blog -> src/pages/blog/index.tsx', '/blog/:slug -> src/pages/blog/[slug].tsx']);
    expect(routes[0]?.via).toEqual(['src/pages/_app.tsx', 'src/pages/_document.tsx']);
  });

  it('[INTENT-005] discovers Astro pages', () => {
    const routes = discoverRoutes(
      {
        'package.json': '{"devDependencies":{"astro":"5.0.0"}}',
        'src/pages/index.astro': '---\n---\n<h1>Home</h1>',
        'src/pages/about.md': '# About',
        'src/pages/blog/[slug].astro': '<h1>Post</h1>',
        'src/pages/docs/[...path].astro': '<h1>Docs</h1>',
        'src/pages/_draft.astro': '<h1>Draft</h1>',
        'src/pages/feed.xml.ts': 'export function GET() {}',
        'src/components/Card.astro': '<div />',
      },
      config(),
    );
    expect(summary(routes)).toEqual(['/ -> src/pages/index.astro', '/about -> src/pages/about.md', '/blog/:slug -> src/pages/blog/[slug].astro', '/docs/* -> src/pages/docs/[...path].astro']);
  });

  it('[INTENT-005] discovers SvelteKit pages with layouts and load modules', () => {
    const routes = discoverRoutes(
      {
        'src/routes/+layout.svelte': '<slot />',
        'src/routes/+page.svelte': '<h1>Home</h1>',
        'src/routes/(app)/dashboard/+page.svelte': '<h1>Dashboard</h1>',
        'src/routes/(app)/dashboard/+page.server.ts': 'export function load() {}',
        'src/routes/(app)/+layout.svelte': '<slot />',
        'src/routes/blog/[slug]/+page.svelte': '<h1>Post</h1>',
        'src/routes/blog/[slug]/+page.ts': 'export function load() {}',
        'src/routes/[[lang]]/about/+page.svelte': '<h1>About</h1>',
        'src/routes/files/[...path]/+page.svelte': '<h1>Files</h1>',
        'src/routes/items/[id=integer]/+page.svelte': '<h1>Item</h1>',
        'src/routes/api/data/+server.ts': 'export function GET() {}',
      },
      config(),
    );
    expect(summary(routes)).toEqual([
      '/ -> src/routes/+page.svelte',
      '/:lang?/about -> src/routes/[[lang]]/about/+page.svelte',
      '/blog/:slug -> src/routes/blog/[slug]/+page.svelte',
      '/dashboard -> src/routes/(app)/dashboard/+page.svelte',
      '/files/* -> src/routes/files/[...path]/+page.svelte',
      '/items/:id -> src/routes/items/[id=integer]/+page.svelte',
    ]);
    expect(routes.find((r) => r.path === '/dashboard')?.via).toEqual(['src/routes/+layout.svelte', 'src/routes/(app)/+layout.svelte', 'src/routes/(app)/dashboard/+page.server.ts']);
    expect(routes.find((r) => r.path === '/blog/:slug')?.via).toEqual(['src/routes/+layout.svelte', 'src/routes/blog/[slug]/+page.ts']);
  });
});

describe('React Router route tables', () => {
  const pages = {
    'src/pages/Home.tsx': 'export function Home() { return null; }',
    'src/pages/Products.tsx': 'export default function Products() { return null; }',
    'src/pages/ProductDetail.tsx': 'export function ProductDetail() { return null; }',
    'src/pages/Settings.tsx': 'export default function Settings() { return null; }',
    'src/pages/Profile.tsx': 'export function Profile() { return null; }',
    'src/pages/NotFound.tsx': 'export function NotFound() { return null; }',
    'src/layouts/Shell.tsx': 'export function Shell() { return null; }',
    'src/auth/RequireAuth.tsx': 'export function RequireAuth({ children }) { return children; }',
    'src/main.tsx': `import { App } from './App';\nimport './index.css';\nrender(<App />);`,
    'src/index.css': 'body { margin: 0 }',
  };

  it('[INTENT-005] reads object route tables with children, index, lazy and Component forms', () => {
    const routes = discoverRoutes(
      {
        ...pages,
        'src/App.tsx': [
          `import { createBrowserRouter, RouterProvider } from 'react-router-dom';`,
          `import { lazy } from 'react';`,
          `import { Home } from './pages/Home';`,
          `import { ProductDetail } from './pages/ProductDetail';`,
          `import { Profile } from './pages/Profile';`,
          `import { NotFound } from './pages/NotFound';`,
          `import { Shell } from './layouts/Shell';`,
          `import { RequireAuth } from './auth/RequireAuth';`,
          `const Products = lazy(() => import('./pages/Products'));`,
          `const links = [{ path: '/not-a-route', label: 'x' }];`,
          `const router = createBrowserRouter([`,
          `  {`,
          `    path: '/',`,
          `    element: <Shell />,`,
          `    children: [`,
          `      { index: true, element: <Home /> },`,
          `      { path: 'products', element: <Products /> },`,
          `      { path: 'products/:id', Component: ProductDetail },`,
          `      { path: 'account', children: [`,
          `        { path: 'settings', lazy: () => import('./pages/Settings') },`,
          `        { path: 'profile', element: <RequireAuth><Profile /></RequireAuth> },`,
          `      ] },`,
          `      { path: '*', element: <NotFound /> },`,
          `    ],`,
          `  },`,
          `]);`,
          `export function App() { return <RouterProvider router={router} />; }`,
        ].join('\n'),
      },
      config(),
    );
    expect(summary(routes)).toEqual([
      '/ -> src/pages/Home.tsx',
      '/* -> src/pages/NotFound.tsx',
      '/account/profile -> src/pages/Profile.tsx',
      '/account/settings -> src/pages/Settings.tsx',
      '/products -> src/pages/Products.tsx',
      '/products/:id -> src/pages/ProductDetail.tsx',
    ]);
    const profile = routes.find((r) => r.path === '/account/profile');
    expect(profile).toMatchObject({ definedIn: 'src/App.tsx', source: 'filesystem', dynamic: false });
    expect(profile?.via).toEqual(['src/layouts/Shell.tsx', 'src/auth/RequireAuth.tsx', 'src/main.tsx']);
    expect(routes.find((r) => r.path === '/products/:id')?.dynamic).toBe(true);
  });

  it('[INTENT-005] reads nested JSX <Route> trees', () => {
    const routes = discoverRoutes(
      {
        ...pages,
        'src/App.tsx': [
          `import { BrowserRouter, Routes, Route } from 'react-router-dom';`,
          `import { Home } from './pages/Home';`,
          `import Products from './pages/Products';`,
          `import { ProductDetail } from './pages/ProductDetail';`,
          `import Settings from './pages/Settings';`,
          `import { NotFound } from './pages/NotFound';`,
          `import { Shell } from './layouts/Shell';`,
          `import { RequireAuth } from './auth/RequireAuth';`,
          `export function App() {`,
          `  return (`,
          `    <BrowserRouter>`,
          `      <Routes>`,
          `        <Route element={<Shell />}>`,
          `          <Route index element={<Home />} />`,
          `          <Route path="products">`,
          `            <Route index element={<Products />} />`,
          `            <Route path=":id" element={<ProductDetail />} />`,
          `          </Route>`,
          `          <Route path={'/settings'} element={<RequireAuth><Settings /></RequireAuth>} />`,
          `        </Route>`,
          `        <Route path="*" element={<NotFound />} />`,
          `      </Routes>`,
          `    </BrowserRouter>`,
          `  );`,
          `}`,
        ].join('\n'),
      },
      config({ framework: 'react-router' }),
    );
    expect(summary(routes)).toEqual([
      '/ -> src/pages/Home.tsx',
      '/* -> src/pages/NotFound.tsx',
      '/products -> src/pages/Products.tsx',
      '/products/:id -> src/pages/ProductDetail.tsx',
      '/settings -> src/pages/Settings.tsx',
    ]);
    expect(routes.find((r) => r.path === '/settings')?.via).toEqual(['src/layouts/Shell.tsx', 'src/auth/RequireAuth.tsx', 'src/main.tsx']);
    expect(routes.find((r) => r.path === '/*')?.via).toEqual(['src/main.tsx']);
  });

  it('[INTENT-005] follows a route table imported as the children of a layout route', () => {
    const routes = discoverRoutes(
      {
        ...pages,
        'src/routes.tsx': [
          `import { Home } from './pages/Home';`,
          `import Products from './pages/Products';`,
          `export const routes: AppRoute[] = [`,
          `  { path: '/', element: <Home /> },`,
          `  { path: '/products', element: <Products /> },`,
          `];`,
        ].join('\n'),
        'src/App.tsx': [
          `import { createBrowserRouter } from 'react-router';`,
          `import { routes } from './routes';`,
          `import { Shell } from './layouts/Shell';`,
          `const router = createBrowserRouter([{ element: <Shell />, children: routes }]);`,
          `export function App() { return null; }`,
        ].join('\n'),
      },
      config(),
    );
    expect(summary(routes)).toEqual(['/ -> src/pages/Home.tsx', '/products -> src/pages/Products.tsx']);
    expect(routes[0]).toMatchObject({ definedIn: 'src/routes.tsx', via: ['src/layouts/Shell.tsx', 'src/App.tsx', 'src/main.tsx'] });
  });

  it('[INTENT-005] reads the React Router framework route config', () => {
    const routes = discoverRoutes(
      {
        'app/routes.ts': [
          `import { type RouteConfig, index, layout, prefix, route } from '@react-router/dev/routes';`,
          `export default [`,
          `  index('routes/home.tsx'),`,
          `  route('about', './routes/about.tsx'),`,
          `  layout('./layouts/shop.tsx', [`,
          `    ...prefix('shop', [index('./routes/shop.tsx'), route(':id', './routes/item.tsx')]),`,
          `  ]),`,
          `] satisfies RouteConfig;`,
        ].join('\n'),
        'app/routes/home.tsx': 'export default function Home() { return null; }',
        'app/routes/about.tsx': 'export default function About() { return null; }',
        'app/routes/shop.tsx': 'export default function Shop() { return null; }',
        'app/routes/item.tsx': 'export default function Item() { return null; }',
        'app/layouts/shop.tsx': 'export default function ShopLayout() { return null; }',
      },
      config(),
    );
    expect(summary(routes)).toEqual(['/ -> app/routes/home.tsx', '/about -> app/routes/about.tsx', '/shop -> app/routes/shop.tsx', '/shop/:id -> app/routes/item.tsx']);
    expect(routes.find((r) => r.path === '/shop/:id')?.via).toEqual(['app/layouts/shop.tsx']);
  });
});

describe('configuration', () => {
  const files = {
    'web/package.json': '{"dependencies":{"next":"15.0.0"}}',
    'web/app/page.tsx': 'export default function Home() { return null; }',
    'web/app/account/[id]/page.tsx': 'export default function Account() { return null; }',
    'web/app/admin/page.tsx': 'export default function Admin() { return null; }',
    'web/app/admin/users/page.tsx': 'export default function Users() { return null; }',
    'other/app/secret/page.tsx': 'export default function Secret() { return null; }',
  };

  it('[INTENT-005] scopes discovery to appDir and removes excluded routes', () => {
    const routes = discoverRoutes(files, config({ appDir: 'web', exclude: ['/admin/**', '/admin'] }));
    expect(summary(routes)).toEqual(['/ -> web/app/page.tsx', '/account/:id -> web/app/account/[id]/page.tsx']);
    expect(discoverRoutes(files, config({ appDir: './web', exclude: ['web/app/admin/**'] })).map((r) => r.path)).toEqual(['/', '/account/:id']);
    expect(discoverRoutes(files, config({ appDir: 'web', framework: 'none' }))).toEqual([]);
    expect(discoverRoutes(files, config({ appDir: 'web', discover: [] }))).toEqual([]);
  });

  it('[INTENT-005] lets a configured route override the discovered one and keeps its definition', () => {
    const routes = discoverRoutes(
      files,
      config({
        appDir: 'web',
        include: [
          { path: '/account/:accountId', name: 'Account', authProfile: 'member', critical: true },
          { path: '/legacy/report', name: 'Legacy report' },
        ],
      }),
    );
    const account = routes.filter((r) => r.path.startsWith('/account'));
    expect(account).toHaveLength(1);
    expect(account[0]).toMatchObject({
      path: '/account/:accountId',
      source: 'configured',
      name: 'Account',
      dynamic: true,
      file: 'web/app/account/[id]/page.tsx',
      config: { authProfile: 'member', critical: true },
    });
    expect(routes.find((r) => r.path === '/legacy/report')).toMatchObject({ source: 'configured', file: null, name: 'Legacy report' });
    expect(routes.find((r) => r.path === '/')?.source).toBe('filesystem');
  });

  it('[INTENT-005] keeps only sitemap entries inside the origin allowlist and records their source', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url><loc>https://shop.example.com/</loc></url>
      <url><loc> https://shop.example.com/account/42?ref=a&amp;b=1 </loc></url>
      <url><loc><![CDATA[https://shop.example.com/campaign/summer/]]></loc></url>
      <url><LOC>https://shop.example.com/help</LOC></url>
      <url><loc>https://evil.example.net/steal</loc></url>
      <url><loc>http://shop.example.com/insecure</loc></url>
      <url><loc>javascript:alert(1)</loc></url>
      <url><loc>not a url</loc></url>
    </urlset>`;
    const paths = routesFromSitemap(xml, ['https://shop.example.com', 'nonsense']);
    expect(paths).toEqual(['/', '/account/42', '/campaign/summer', '/help']);
    expect(routesFromSitemap(xml, [])).toEqual([]);

    const routes = discoverRoutes(files, config({ appDir: 'web', discover: ['filesystem', 'sitemap'] }), { sitemapPaths: paths });
    // /account/42 is already covered by /account/:id; the others are new and carry their source.
    expect(routes.map((r) => `${r.path} ${r.source}`)).toEqual([
      '/ filesystem',
      '/account/:id filesystem',
      '/admin filesystem',
      '/admin/users filesystem',
      '/campaign/summer sitemap',
      '/help sitemap',
    ]);
    expect(discoverRoutes(files, config({ appDir: 'web' }), { sitemapPaths: paths }).some((r) => r.source === 'sitemap')).toBe(false);
  });

  it('[INTENT-005] matches concrete and parametrised paths against route patterns', () => {
    expect(matchRoutePath('/products/:id', '/products/42')).toBeGreaterThan(0);
    expect(matchRoutePath('/products/:id', '/products/:param')).toBeGreaterThan(0);
    expect(matchRoutePath('/products/:id', '/products')).toBe(-1);
    expect(matchRoutePath('/products', '/products/42')).toBe(-1);
    expect(matchRoutePath('/docs/*', '/docs/a/b')).toBeGreaterThan(0);
    expect(matchRoutePath('/products/new', '/products/new')).toBeGreaterThan(matchRoutePath('/products/:id', '/products/new'));
  });
});
