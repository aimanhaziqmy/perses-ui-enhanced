import { describe, expect, it } from 'vitest';

import { validateShareNamespaceScope } from '../useDashboardSharing';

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
