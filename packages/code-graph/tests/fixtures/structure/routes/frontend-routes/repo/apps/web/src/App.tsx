import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthGate } from './components/AuthGate';
import { ShopLayout } from './components/ShopLayout';
import { Home } from './pages/Home';
import { Cart } from './pages/Cart';
import { SettingsRoutes } from './pages/settings/SettingsRoutes';
import { Legacy, PATHS } from './paths';
import { PROMO_BASE } from './promo';

const Products = lazy(() => import('./pages/Products'));
const ProductDetail = lazy(() => import('./pages/ProductDetail'));

const extraRoutes = [{ path: '/help' }];

export function App() {
  return (
    <Routes>
      <Route path={PATHS.HOME} element={<Home />} />
      <Route path={PATHS.PRODUCTS} element={<ShopLayout />}>
        <Route
          index
          element={
            <Suspense fallback={<p>loading</p>}>
              <Products />
            </Suspense>
          }
        />
        <Route path=":productId" element={<ProductDetail />} />
      </Route>
      <Route element={<AuthGate />}>
        <Route path={PATHS.CART} element={<Cart />} />
        <Route path="/settings/*" element={<SettingsRoutes />} />
      </Route>
      <Route path={Legacy.ORDERS} element={<Navigate to={PATHS.CART} replace />} />
      <Route path={`${PROMO_BASE}/today`} element={<Home />} />
      {extraRoutes.map((r) => (
        <Route key={r.path} path={r.path} element={<Home />} />
      ))}
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  );
}
