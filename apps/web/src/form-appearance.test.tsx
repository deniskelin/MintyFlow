import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { Dialog, isAppearancePickerTarget, isFormDirty, requestDialogClose } from './finance';

function fakeTarget(closest: (selector: string) => unknown): EventTarget {
  return { closest } as unknown as EventTarget;
}

describe('form appearance dirty helpers', () => {
  test('dirty combines local field changes with appearance changes', () => {
    expect(isFormDirty(false, false)).toBe(false);
    expect(isFormDirty(true, false)).toBe(true);
    expect(isFormDirty(false, true)).toBe(true);
    expect(isFormDirty(true, true)).toBe(true);
  });

  test('picker-internal change events are ignored by form field handlers', () => {
    expect(isAppearancePickerTarget(null)).toBe(false);
    expect(isAppearancePickerTarget(fakeTarget(() => null))).toBe(false);
    expect(isAppearancePickerTarget({} as EventTarget)).toBe(false);

    const selectors: string[] = [];
    const pickerControl = fakeTarget((selector) => {
      selectors.push(selector);
      return {};
    });
    expect(isAppearancePickerTarget(pickerControl)).toBe(true);
    expect(selectors).toHaveLength(1);
    for (const className of ['.icon-swatches', '.icon-palette-control', '.icon-color-panel', '.portfolio-picker']) {
      expect(selectors[0]).toContain(className);
    }
  });

  test('dialog close requests ask for confirmation only when dirty', () => {
    const confirm = vi.fn();
    const close = vi.fn();
    requestDialogClose(false, confirm, close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();

    close.mockClear();
    requestDialogClose(true, confirm, close);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });
});

describe('Dialog close request markup', () => {
  test('close button remains a plain button and uses the shared confirmation classes', () => {
    const html = renderToStaticMarkup(
      <Dialog
        close={() => {}}
        onRequestClose={() => {}}
        title="Есть несохранённые изменения"
        description="Если уйти сейчас, введённые данные в этом разделе будут потеряны."
        initialFocus=".settings-dialog-actions .secondary"
      >
        <div className="settings-dialog-actions">
          <button type="button" className="secondary" autoFocus>
            Остаться
          </button>
          <button type="button">Продолжить</button>
        </div>
      </Dialog>,
    );
    expect(html).toContain('aria-label="Закрыть"');
    expect(html).toContain('type="button"');
    expect(html).toContain('settings-dialog-actions');
    expect(html).toContain('Остаться');
    expect(html).toContain('Продолжить');
  });
});
