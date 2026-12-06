import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { App } from '@/app';

describe('App', () => {
  test('shows the login form when there is no session', async () => {
    render(<App />);
    expect(
      await screen.findByText('Sign in to naturali engine')
    ).toBeInTheDocument();
  });

  test('shows the workspace when a session is restored', async () => {
    localStorage.setItem('naturali_engine_token', 'test-token');
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'naturali engine' })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Sign in to naturali engine')
    ).not.toBeInTheDocument();
  });
});
