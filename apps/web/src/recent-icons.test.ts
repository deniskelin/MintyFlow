import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { accountsRu } from './accounts-ru';
import { HomeContext } from './home-context';
import {
  RECENT_ICONS_KEY,
  clearRecentIcons,
  readRecentIcons,
  remember,
  type RecentIconsStorage,
} from './recent-icons';
import { settingsRu } from './settings-ru';
import { VisualizationSettings } from './visualization-settings';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: RecentIconsStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
  return { storage, data };
}

function storedIcons(value: string): ReturnType<typeof memoryStorage> {
  return memoryStorage({ [RECENT_ICONS_KEY]: value });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Недавние значки: чтение и валидация', () => {
  test('ключ истории имеет ожидаемое имя', () => {
    expect(RECENT_ICONS_KEY).toBe('mintyflow.recentIcons');
  });

  test('отсутствие ключа и пустой массив — валидная пустая история', () => {
    const absent = memoryStorage();
    expect(readRecentIcons(absent.storage)).toEqual({ status: 'empty', icons: [] });

    const empty = storedIcons('[]');
    expect(readRecentIcons(empty.storage)).toEqual({ status: 'empty', icons: [] });
  });

  test('валидный непустой массив сохраняет порядок и пропускает lucide-значки', () => {
    const { storage } = storedIcons(JSON.stringify(['wallet', 'lucide:Bike', 'home']));
    expect(readRecentIcons(storage)).toEqual({ status: 'valid', icons: ['wallet', 'lucide:Bike', 'home'] });
  });

  test('массив длиннее пяти считается повреждённой историей', () => {
    const { storage } = storedIcons(JSON.stringify(['wallet', 'coins', 'home', 'car', 'bus', 'plane']));
    expect(readRecentIcons(storage)).toEqual({ status: 'corrupted' });
  });

  test('дубликаты считаются повреждённой историей', () => {
    const { storage } = storedIcons(JSON.stringify(['wallet', 'coins', 'wallet']));
    expect(readRecentIcons(storage)).toEqual({ status: 'corrupted' });
  });

  test('невалидные элементы и значения других типов считаются повреждённой историей', () => {
    for (const value of [
      JSON.stringify(['wallet', 'unknownIcon']),
      JSON.stringify(['wallet', 'lucide:bike']),
      JSON.stringify(['wallet', 42]),
      JSON.stringify(['wallet', null]),
      JSON.stringify(['wallet', { id: 'home' }]),
    ]) {
      const { storage } = storedIcons(value);
      expect(readRecentIcons(storage)).toEqual({ status: 'corrupted' });
    }
  });

  test('битый JSON и значения не-массивы считаются повреждённой историей', () => {
    for (const value of ['{', '', 'not-json', 'null', '{"wallet":true}', '"wallet"', '42', 'true']) {
      const { storage } = storedIcons(value);
      expect(readRecentIcons(storage)).toEqual({ status: 'corrupted' });
    }
  });

  test('ошибка getItem возвращает ошибку доступа', () => {
    const storage: RecentIconsStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(readRecentIcons(storage)).toEqual({ status: 'error' });
  });

  test('по умолчанию используется localStorage браузера', () => {
    const { storage } = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    expect(readRecentIcons()).toEqual({ status: 'empty', icons: [] });
    expect(remember('wallet')).toEqual({ ok: true, icons: ['wallet'] });
    expect(readRecentIcons()).toEqual({ status: 'valid', icons: ['wallet'] });
    expect(clearRecentIcons()).toEqual({ ok: true });
    expect(readRecentIcons()).toEqual({ status: 'empty', icons: [] });
  });
});

describe('Недавние значки: запись, добавление и очистка', () => {
  test('remember добавляет значок в начало без дублей и ограничивает список пятью', () => {
    const { storage, data } = storedIcons(JSON.stringify(['wallet', 'coins', 'home', 'car', 'bus']));
    expect(remember('pawPrint', storage)).toEqual({
      ok: true,
      icons: ['pawPrint', 'wallet', 'coins', 'home', 'car'],
    });
    expect(JSON.parse(data.get(RECENT_ICONS_KEY)!)).toEqual(['pawPrint', 'wallet', 'coins', 'home', 'car']);

    expect(remember('home', storage)).toEqual({
      ok: true,
      icons: ['home', 'pawPrint', 'wallet', 'coins', 'car'],
    });
  });

  test('remember в пустую историю записывает один значок', () => {
    const { storage, data } = storedIcons('[]');
    expect(remember('lucide:Bike', storage)).toEqual({ ok: true, icons: ['lucide:Bike'] });
    expect(data.get(RECENT_ICONS_KEY)).toBe('["lucide:Bike"]');
  });

  test('remember заменяет повреждённую историю валидным списком из одного значка', () => {
    const { storage, data } = storedIcons('{broken');
    expect(remember('wallet', storage)).toEqual({ ok: true, icons: ['wallet'] });
    expect(data.get(RECENT_ICONS_KEY)).toBe('["wallet"]');
  });

  test('remember не пишет невалидный значок', () => {
    const { storage, data } = storedIcons('[]');
    expect(remember('lucide:bike', storage)).toEqual({ ok: false, reason: 'invalid' });
    expect(data.has(RECENT_ICONS_KEY)).toBe(true);
    expect(data.get(RECENT_ICONS_KEY)).toBe('[]');
  });

  test('remember не бросает наружу ошибку getItem и не пытается писать', () => {
    const setItem = vi.fn();
    const storage: RecentIconsStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem,
      removeItem: () => undefined,
    };
    expect(remember('wallet', storage)).toEqual({ ok: false, reason: 'error' });
    expect(setItem).not.toHaveBeenCalled();
  });

  test('remember не бросает наружу ошибку setItem', () => {
    const { storage } = storedIcons('[]');
    const failing: RecentIconsStorage = {
      ...storage,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(remember('wallet', failing)).toEqual({ ok: false, reason: 'error' });
  });

  test('очистка удаляет только ключ истории через removeItem', () => {
    const removeItem = vi.fn();
    const storage: RecentIconsStorage = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem,
    };
    expect(clearRecentIcons(storage)).toEqual({ ok: true });
    expect(removeItem).toHaveBeenCalledTimes(1);
    expect(removeItem).toHaveBeenCalledWith(RECENT_ICONS_KEY);
  });

  test('очистка сохраняет остальные ключи хранилища', () => {
    const { storage, data } = memoryStorage({
      [RECENT_ICONS_KEY]: JSON.stringify(['wallet']),
      'mintyflow.other': 'keep',
    });
    expect(clearRecentIcons(storage)).toEqual({ ok: true });
    expect(data.has(RECENT_ICONS_KEY)).toBe(false);
    expect(data.get('mintyflow.other')).toBe('keep');
  });

  test('ошибка removeItem возвращает неуспех без исключения', () => {
    const storage: RecentIconsStorage = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(clearRecentIcons(storage)).toEqual({ ok: false });
  });
});

describe('VisualizationSettings', () => {
  function renderVisualization() {
    const home = {
      preferences: { theme: 'system', paletteId: 'mint', compactAccounts: false },
      patchPreferences: () => undefined,
    } as never;
    return renderToStaticMarkup(
      createElement(HomeContext.Provider, { value: home }, createElement(VisualizationSettings)),
    );
  }

  test('показывает оформление, блок значков, пояснение и статус загрузки без каталога Lucide', () => {
    const html = renderVisualization();
    expect(html).toContain('class="settings-pair"');
    expect(html).toContain(settingsRu.visualization.title);
    expect(html).toContain(settingsRu.visualization.appearance);
    expect(html).toContain(settingsRu.visualization.icons);
    expect(html).toContain(settingsRu.visualization.iconsHint);
    expect(html).toContain('role="status"');
    expect(html).toContain('Компактный список счетов');
    expect(html).toContain(accountsRu.accountList.compactHint);
    expect(html).toContain(settingsRu.visualization.recentIcons);
    expect(html).toContain('type="radio"');
    expect(html).toContain('theme-slider');
    expect(html).toContain('setting-toggle');
    expect(html).not.toContain('Поиск значков');
    expect(html).not.toContain('Вся библиотека Lucide');
  });
});
