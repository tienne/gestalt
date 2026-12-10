import { createBrowserRouter } from 'react-router-dom';
import { AdminShell, Dashboard } from './pages';
import { userRoutes } from './user-routes';

export const router = createBrowserRouter([
  {
    path: '/admin',
    element: <AdminShell />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'users', children: userRoutes },
    ],
  },
]);
