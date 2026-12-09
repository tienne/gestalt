import { UserDetail, Users } from './pages';

export const userRoutes = [
  { index: true, element: <Users /> },
  { path: ':userId', element: <UserDetail /> },
];
