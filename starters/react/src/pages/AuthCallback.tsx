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
      <AuthCallback
        afterSignInUrl="/dashboard"
        navigate={handleNavigate}
        loading={<p>Signing you in…</p>}
        error={(message) => <p role="alert">Sign-in did not finish: {message}</p>}
      />
    </main>
  );
}
