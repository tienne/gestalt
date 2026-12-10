import { Route, Routes } from 'react-router-dom';
import { Profile } from './Profile';
import { Security } from './Security';

export function SettingsRoutes() {
  return (
    <Routes>
      <Route path="profile" element={<Profile />} />
      <Route path="security" element={<Security />} />
    </Routes>
  );
}
