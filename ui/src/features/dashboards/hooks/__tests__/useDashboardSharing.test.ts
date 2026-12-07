import { describe, expect, it } from 'vitest';

import { resolveInitialShareNamespaceScope, validateShareNamespaceScope } from '../useDashboardSharing';

describe('validateShareNamespaceScope', () => {
  it('rejects empty or whitespace-only namespace scopes', () => {
    expect(validateShareNamespaceScope('')).toBe('Select an explicit namespace scope before publishing.');
    expect(validateShareNamespaceScope('   ')).toBe('Select an explicit namespace scope before publishing.');
  });

  it('rejects wildcard * namespace scope', () => {
    expect(validateShareNamespaceScope('*')).toBe('Select an explicit namespace scope before publishing.');
    expect(validateShareNamespaceScope(' * ')).toBe('Select an explicit namespace scope before publishing.');
  });

  it('accepts explicit tenant namespace scopes', () => {
    expect(validateShareNamespaceScope('payments-prod')).toBeNull();
    expect(validateShareNamespaceScope(' observability ')).toBeNull();
  });
});

describe('resolveInitialShareNamespaceScope', () => {
  it('never returns wildcard * even when an existing share had *', () => {
    expect(resolveInitialShareNamespaceScope(['*'], ['payments-prod'])).toBe('payments-prod');
    expect(resolveInitialShareNamespaceScope(['*'], [])).toBe('');
  });

  it('preserves explicit existing share namespace and falls back to availableNamespaces[0]', () => {
    expect(resolveInitialShareNamespaceScope(['observability'], ['payments-prod'])).toBe('observability');
    expect(resolveInitialShareNamespaceScope([], ['payments-prod'])).toBe('payments-prod');
  });
});
