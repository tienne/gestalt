import { lazy, Suspense } from 'react';
import { Button } from 'src/ui';
import { Legacy } from 'src/pages/Legacy';

const Catalog = lazy(() => import('./pages/Catalog'));

export function useTitle() {
  return <title>store</title>;
}

export const App = () => (
  <Suspense fallback={<Button>wait</Button>}>
    <Catalog items={[]} />
    <Legacy />
  </Suspense>
);
