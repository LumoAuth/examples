import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthCallback } from '@lumoauth/react';

export default function AuthCallbackPage() {
  const navigate = useNavigate();
  const handleNavigate = useCallback(
    (url: string) => {
      navigate(url, { replace: true });
    },
    [navigate],
  );

  return (
    <main style={{ maxWidth: 640, margin: '3rem auto', padding: '0 1.5rem' }}>
      <div className="card">
        <AuthCallback
          afterSignInUrl="/"
          navigate={handleNavigate}
          loading={<p>Completing sign-in with LumoAuth...</p>}
          error={(message) => <p role="alert" style={{ color: 'var(--danger)' }}>Sign-in failed: {message}</p>}
        />
      </div>
    </main>
  );
}
