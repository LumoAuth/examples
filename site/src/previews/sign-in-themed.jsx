import { SignIn } from '@lumoauth/react';

export default function ThemedSignInDemo() {
  return (
    <SignIn
      appearance={{
        variables: {
          '--la-primary': '#4f46e5',
          '--la-primary-hover': '#4338ca',
          '--la-primary-text': '#ffffff',
          '--la-radius-lg': '18px',
          '--la-radius-md': '10px',
          '--la-font-family': 'Georgia, serif',
        },
      }}
    />
  );
}
