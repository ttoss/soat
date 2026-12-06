import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';

import { AuthProvider } from '@/auth/authContext';
import { LoginForm } from '@/auth/loginForm';
import { BRAND_ASSETS } from '@/lib/brandAssets';

const renderLogin = () => {
  return render(
    <AuthProvider>
      <LoginForm />
    </AuthProvider>
  );
};

describe('LoginForm', () => {
  test('renders the username and password fields', () => {
    renderLogin();
    expect(screen.getByText('Sign in to naturali engine')).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  test('shows an error message when credentials are rejected', async () => {
    renderLogin();
    await userEvent.type(screen.getByLabelText('Username'), 'tester');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
  });

  test('renders the naturali engine wordmark from the brand masters', () => {
    renderLogin();
    const wordmark = screen.getByRole('img', { name: 'naturali engine' });
    expect(wordmark.getAttribute('src')).toBe(BRAND_ASSETS.wordmark.light);
    const darkSource = wordmark.parentElement?.querySelector('source');
    expect(darkSource?.getAttribute('media')).toBe(
      '(prefers-color-scheme: dark)'
    );
    expect(darkSource?.getAttribute('srcset')).toBe(BRAND_ASSETS.wordmark.dark);
  });

  test('uses the action variant for the submit button', () => {
    renderLogin();
    const submit = screen.getByRole('button', { name: 'Sign in' });
    expect(submit).toHaveClass('bg-action');
  });

  test('submits valid credentials without showing an error', async () => {
    renderLogin();
    await userEvent.type(screen.getByLabelText('Username'), 'tester');
    await userEvent.type(screen.getByLabelText('Password'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    // On success the form's parent swaps it out; here it simply clears errors.
    expect(screen.queryByText('Invalid credentials')).not.toBeInTheDocument();
  });
});
