import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Forecast } from './forecast';
import { NavigationContext } from './navigation-context';
import { dashboardRu } from './dashboard-ru';
import { ru } from './ru';

describe('Forecast', () => {
  test('shows an explicit empty state instead of an endless forecast calculation', () => {
    const html = renderToStaticMarkup(
      <NavigationContext
        value={{
          open: () => undefined,
          navigate: () => undefined,
          settingsAvailable: false,
          pending: undefined,
          complete: () => undefined,
        }}
      >
        <Forecast
          viewerId="viewer"
          scope={[]}
          rows={[]}
          date="2026-12-12"
          period={null}
          applyPeriod={() => undefined}
          resetPeriod={() => undefined}
          reload={() => undefined}
          open={() => undefined}
          title={() => ''}
        />
      </NavigationContext>,
    );
    expect(html).toContain(dashboardRu.noSelection);
    expect(html).not.toContain(ru.calculating);
  });
});
