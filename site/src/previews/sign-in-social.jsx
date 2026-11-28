import { SignIn } from '@lumoauth/react';

export default function SignInWithSocialDemo() {
  return <SignIn socialProviders={['google', 'github', 'microsoft']} />;
}
