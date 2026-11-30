import { Outlet, createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Footer } from './components/Footer';
import { Nav } from './components/Nav';
import { routes } from './routes';

function Layout() {
  return (
    <>
      <Nav />
      <main className="site-main">
        <div className="container">
          <Outlet />
        </div>
      </main>
      <Footer />
    </>
  );
}

const router = createBrowserRouter([{ element: <Layout />, children: routes }]);

export function App() {
  return <RouterProvider router={router} />;
}
