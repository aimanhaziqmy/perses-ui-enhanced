import { ThemeProvider } from '@mui/material/styles';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { createAppTheme } from '@/theme/appTheme';
import { SecretsTabCard } from '../DatasourcesResourceTabs';

describe('DatasourcesResourceTabs', () => {
  const theme = createAppTheme('dark');

  it('renders SecretsTabCard with empty state and header controls', () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <SecretsTabCard
          secretSearch=""
          onChangeSecretSearch={vi.fn()}
          secretScopeFilter="all"
          onChangeSecretScopeFilter={vi.fn()}
          allSecrets={[]}
          globalSecretsCount={0}
          filteredSecrets={[]}
          projects={[]}
          canCreateAnySecret
          loading={false}
          canManageSecrets={() => true}
          canManageGlobalSecrets
          onOpenCreate={vi.fn()}
          onOpenEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(html).toContain('Add secret');
    expect(html).toContain('No secrets found. Create a GlobalSecret or Project Secret');
  });
});
