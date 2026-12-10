import { Suspense } from 'react';

function KioskLayout() {
  return <main />;
}

function MenuBoard() {
  return <ul />;
}

function MenuItem() {
  return <li />;
}

function Guard({ children }: { children: JSX.Element }) {
  return children;
}

export const kioskRoutes = {
  menu: {
    link: '/menu',
    title: 'menu',
    layout: <KioskLayout />,
    subItems: [
      {
        link: '/board',
        element: () => (
          <Suspense fallback={<></>}>
            {
              <Guard>
                <MenuBoard />
              </Guard>
            }
          </Suspense>
        ),
      },
      { link: '/:itemId', element: () => <MenuItem /> },
    ],
  },
};
