import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { loadConfig } from './client/config';
import App from './components/App';
import Join from './pages/Join';
import Privacy from './pages/Privacy';
import './styles.css';

const Admin = lazy(() => import('./admin/AdminApp')); // admin code never ships to regular visitors

function Page() {
  const path = location.pathname;
  if (path === '/admin' || path.startsWith('/admin/'))
    return (
      <Suspense fallback={null}>
        <Admin />
      </Suspense>
    );
  if (path === '/join') return <Join />;
  if (path === '/privacy') return <Privacy />;
  return <App />;
}

loadConfig().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  ),
);
