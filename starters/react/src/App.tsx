import { Link, Route, Routes } from 'react-router-dom';
import { RedirectToSignIn, SignedIn, SignedOut, SignInButton } from '@lumoauth/react';
import Header from './components/Header';
import AuthCallbackPage from './pages/AuthCallback';
import Dashboard from './pages/Dashboard';

function Home() {
  return (
    <main style={{ maxWidth: 640, margin: '3rem auto', padding: '0 1.5rem' }}>
      <h1>React starter</h1>
      <SignedOut>
        <p>Sign in through the hosted LumoAuth page to open the dashboard.</p>
        <SignInButton />
      </SignedOut>
      <SignedIn>
        <p>You are signed in.</p>
        <p>
          <Link to="/dashboard">Open the dashboard</Link>
        </p>
      </SignedIn>
    </main>
  );
}

export default function App() {
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', color: '#111827' }}>
      <Header />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route
          path="/dashboard"
          element={
            <>
              <SignedIn>
                <Dashboard />
              </SignedIn>
              <SignedOut>
                <RedirectToSignIn />
              </SignedOut>
            </>
          }
        />
      </Routes>
    </div>
  );
}
