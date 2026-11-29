import { Route, Routes } from 'react-router-dom';
import AuthCallbackPage from './pages/AuthCallback';
import FleetConsole from './pages/FleetConsole';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<FleetConsole />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
    </Routes>
  );
}
