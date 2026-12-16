import { AuthCallback } from '@lumoauth/react';

export default function AuthCallbackDemo() {
  return <AuthCallback afterSignInUrl="/dashboard" />;
}
