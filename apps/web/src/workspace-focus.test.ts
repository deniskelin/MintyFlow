import { describe, expect, test } from 'vitest';
import { initialDocumentFocusSuppressed } from './workspace-focus';

describe('начальный фокус главной', () => {
  test('прямая загрузка не переводит фокус на заголовок главной', () => {
    expect(initialDocumentFocusSuppressed('home', 'initial')).toBe(true);
  });

  test('SPA-переход на главную сохраняет фокус на заголовке', () => {
    expect(initialDocumentFocusSuppressed('home', 'push')).toBe(false);
    expect(initialDocumentFocusSuppressed('home', 'popstate')).toBe(false);
    expect(initialDocumentFocusSuppressed('home', 'replace')).toBe(false);
  });

  test('начальный фокус других экранов не подавляется', () => {
    expect(initialDocumentFocusSuppressed('accounts', 'initial')).toBe(false);
    expect(initialDocumentFocusSuppressed('portfolio', 'initial')).toBe(false);
  });
});
