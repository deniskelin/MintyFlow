import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  ALL_TIME_UI_RANGE,
  DataArchive,
  DataArchiveRequestError,
  ImportPreviewView,
  blockedPortfoliosMissingExclusion,
  buildImportDecisions,
  confirmArchiveImport,
  createArchiveExport,
  dataArchiveErrorText,
  exportInputForPeriod,
  extractItemResultCounts,
  extractRecordCount,
  formatArchiveSize,
  previewArchiveImport,
  replacedImportPortfolios,
} from './data-archive';
import type {
  DataArchiveImportPreview,
  DataArchiveImportPreviewResponse,
  DataArchiveJob,
  DataArchivePreviewPortfolio,
  DataArchiveCounts,
} from './contracts';
import { dataArchiveExportInputSchema } from './contracts';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { settingsSectionAvailable } from './settings-availability';

const PORTFOLIO = '11111111-1111-4111-8111-111111111111';
const PORTFOLIO_2 = '22222222-2222-4222-8222-222222222222';
const JOB = '33333333-3333-4333-8333-333333333333';

function counts(overrides: Partial<DataArchiveCounts> = {}): DataArchiveCounts {
  return { created: 0, unchanged: 0, replaced: 0, skipped: 0, excluded: 0, ...overrides };
}

function previewPortfolio(overrides: Partial<DataArchivePreviewPortfolio> = {}): DataArchivePreviewPortfolio {
  return {
    portfolioId: PORTFOLIO,
    name: 'Личный',
    archived: false,
    inTrash: false,
    ownership: 'OWNER',
    state: 'READY',
    reason: null,
    counts: counts({ created: 3, unchanged: 2 }),
    byEntity: { operations: counts({ created: 3 }) },
    conflicts: {},
    uniqueCollisions: [],
    warnings: [],
    omitted: {},
    ...overrides,
  };
}

function makePreview(publications: DataArchivePreviewPortfolio[] = [previewPortfolio()]): DataArchiveImportPreview {
  return {
    archiveId: JOB,
    createdAt: '2026-12-29T10:00:00.000Z',
    applicationVersion: '2.22.1',
    sourceTimezone: 'Europe/Moscow',
    operationPeriod: { from: null, to: null },
    partialOperations: false,
    relatedOperations: 0,
    relatedByReason: {},
    importAdvisories: [],
    omittedEntityCounts: {},
    profilesSkipped: { pledges: 0, links: 0 },
    scenariosExcluded: 0,
    portfolios: publications,
    profileChanged: true,
  };
}

function makeJob(overrides: Partial<DataArchiveJob> = {}): DataArchiveJob {
  return {
    id: JOB,
    kind: 'EXPORT',
    status: 'READY',
    createdAt: '2026-12-29T10:00:00.000Z',
    updatedAt: '2026-12-29T10:01:00.000Z',
    expiresAt: '2026-12-29T11:01:00.000Z',
    fileName: 'mintyflow-data-2026-12-29-10-01.zip',
    fileSize: '2048',
    archiveSha256: null,
    operationPeriod: { from: null, to: null },
    errorCode: null,
    result: { entityCounts: { operations: 3, accounts: 1 } },
    preview: null,
    items: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Архив данных: период и вспомогательные функции', () => {
  test('«За всё время» — значение по умолчанию и отправляется без границ', () => {
    const html = renderToStaticMarkup(<DataArchive userId="user-1" />);
    expect(html).toContain('Архив данных');
    expect(html).toContain(ru.presetAllTime);
    expect(html).toContain('Сформировать архив');
    expect(exportInputForPeriod(null)).toEqual({ from: null, to: null });
    expect(dataArchiveExportInputSchema.parse(exportInputForPeriod(null))).toEqual({ from: null, to: null });
    expect(exportInputForPeriod({ mode: 'months', from: '2026-01-01', to: '2026-03-31' })).toEqual({
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(dataArchiveExportInputSchema.parse({ from: '2026-01-01', to: '2026-03-31' })).toEqual({
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(ALL_TIME_UI_RANGE.mode).toBe('dates');
  });

  test('офлайн-режим объясняет недоступность действий', () => {
    const html = renderToStaticMarkup(<DataArchive userId="user-1" offline />);
    expect(html).toContain(settingsRu.dataArchive.offline);
    expect(html).toContain('Сформировать архив');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Сформировать архив/);
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled=""/);
  });

  test('офлайн доступен только раздел архива данных, администрирование остаётся закрытым', () => {
    expect(settingsSectionAvailable('data', true, false)).toBe(true);
    expect(settingsSectionAvailable('security', true, true)).toBe(false);
    expect(settingsSectionAvailable('admin', true, true)).toBe(false);
    expect(settingsSectionAvailable('data', false, false)).toBe(true);
    expect(settingsSectionAvailable('admin', false, false)).toBe(false);
    expect(settingsSectionAvailable('admin', false, true)).toBe(true);
    expect(settingsSectionAvailable('danger', false, true)).toBe(true);
  });

  test('размер файла и счётчики записей извлекаются безопасно', () => {
    expect(formatArchiveSize('512')).toContain('Б');
    expect(formatArchiveSize('2048')).toContain('КБ');
    expect(formatArchiveSize('abc')).toBe('');
    expect(formatArchiveSize(null)).toBe('');
    expect(extractRecordCount({ entityCounts: { operations: 3, accounts: 1 } })).toBe(4);
    expect(extractRecordCount({ records: 7 })).toBe(7);
    expect(extractRecordCount(null)).toBeNull();
    expect(extractItemResultCounts({ created: 2, replaced: 1, unchanged: 4, skipped: 0 })).toEqual({
      created: 2,
      replaced: 1,
      unchanged: 4,
      skipped: 0,
    });
    expect(extractItemResultCounts({ other: 1 })).toBeNull();
  });
});

describe('Архив данных: предпросмотр и решения', () => {
  test('недоступный портфель требует исключения и показывает понятное пояснение', () => {
    const preview = makePreview([
      previewPortfolio({
        portfolioId: PORTFOLIO,
        name: 'Чужой портфель',
        ownership: 'UNAVAILABLE',
        state: 'BLOCKED',
        reason: 'NOT_OWNER',
      }),
    ]);
    expect(blockedPortfoliosMissingExclusion(preview, 'KEEP', {})).toHaveLength(1);
    const html = renderToStaticMarkup(
      <ImportPreviewView preview={preview} defaultPolicy="KEEP" portfolioDecisions={{}} profileDecision="APPLY" />,
    );
    expect(html).toContain(settingsRu.dataArchive.portfolioMustExclude);
    expect(html).toContain(settingsRu.dataArchive.errorCodes.NOT_OWNER);
    expect(html).toContain(settingsRu.dataArchive.decisionRequired);
    expect(html).not.toContain('<option value="REPLACE">');
    expect(html).not.toContain('<option value="KEEP">');

    const excluded = { [PORTFOLIO]: 'EXCLUDE' as const };
    expect(blockedPortfoliosMissingExclusion(preview, 'KEEP', excluded)).toHaveLength(0);
    const excludedHtml = renderToStaticMarkup(
      <ImportPreviewView
        preview={preview}
        defaultPolicy="KEEP"
        portfolioDecisions={excluded}
        profileDecision="APPLY"
      />,
    );
    expect(excludedHtml).toContain(settingsRu.dataArchive.portfolioExcluded);
    expect(excludedHtml).not.toContain(settingsRu.dataArchive.portfolioMustExclude);
  });

  test('замена показывает предупреждение и список портфелей, включая совместные', () => {
    const preview = makePreview([
      previewPortfolio({ portfolioId: PORTFOLIO, name: 'Личный' }),
      previewPortfolio({
        portfolioId: PORTFOLIO_2,
        name: 'Семья',
        ownership: 'SHARED',
        counts: counts({ replaced: 2, unchanged: 1 }),
      }),
    ]);
    expect(replacedImportPortfolios(preview, 'KEEP', {}).map((item) => item.portfolioId)).toEqual([]);
    expect(
      replacedImportPortfolios(preview, 'REPLACE', { [PORTFOLIO]: 'KEEP' }).map((item) => item.portfolioId),
    ).toEqual([PORTFOLIO_2]);
    const html = renderToStaticMarkup(
      <ImportPreviewView
        preview={preview}
        defaultPolicy="REPLACE"
        portfolioDecisions={{ [PORTFOLIO]: 'KEEP' }}
        profileDecision="APPLY"
      />,
    );
    expect(html).toContain(settingsRu.dataArchive.replaceWarningTitle);
    expect(html).toContain(settingsRu.dataArchive.replaceWarning);
    expect(html).toContain('Семья');
    expect(html).toContain(settingsRu.dataArchive.sharedReplaceWarning.replace('{names}', '').trim());
  });

  test('решения импорта не отправляют пустой массив записей', () => {
    expect(buildImportDecisions('KEEP', {}, 'APPLY')).toEqual({ defaultPolicy: 'KEEP', profile: 'APPLY' });
    const decisions = buildImportDecisions('REPLACE', { [PORTFOLIO]: 'EXCLUDE' }, 'SKIP');
    expect(decisions).toEqual({
      defaultPolicy: 'REPLACE',
      profile: 'SKIP',
      portfolios: { [PORTFOLIO]: 'EXCLUDE' },
    });
    expect('records' in decisions).toBe(false);
  });
});

describe('Архив данных: API-клиент и ошибки', () => {
  test('создаёт экспорт с периодом и разбирает ответ', async () => {
    const job = makeJob({ status: 'QUEUED' });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(job), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await createArchiveExport({ from: null, to: null });
    expect(result.id).toBe(JOB);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/account/data-archive/exports');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ from: null, to: null }));
  });

  test('отправляет сырой ZIP на preview и подтверждает импорт', async () => {
    const previewResponse: DataArchiveImportPreviewResponse = {
      jobId: JOB,
      token: 'preview-token-123456',
      preview: makePreview(),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(previewResponse), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeJob({ kind: 'IMPORT', status: 'APPLYING' })), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const file = new File(['zip-bytes'], 'archive.zip', { type: 'application/zip' });
    const preview = await previewArchiveImport(file);
    expect(preview).toEqual(previewResponse);
    const [previewUrl, previewInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(previewUrl).toBe('/api/account/data-archive/imports/preview');
    expect(previewInit.method).toBe('POST');
    expect((previewInit.headers as Record<string, string>)['Content-Type']).toBe('application/zip');
    expect(previewInit.body).toBe(file);

    const confirmed = await confirmArchiveImport({
      jobId: JOB,
      token: previewResponse.token,
      decisions: buildImportDecisions('KEEP', {}, 'APPLY'),
    });
    expect(confirmed.status).toBe('APPLYING');
    const [confirmUrl, confirmInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(confirmUrl).toBe('/api/account/data-archive/imports/confirm');
    expect(JSON.parse(confirmInit.body as string)).toEqual({
      jobId: JOB,
      token: previewResponse.token,
      decisions: { defaultPolicy: 'KEEP', profile: 'APPLY' },
    });
  });

  test('ошибки показываются по коду, без сырого текста сервера', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'CONFLICT', message: 'secret financial detail' }), {
        status: 409,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(createArchiveExport({ from: null, to: null })).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect(dataArchiveErrorText(new DataArchiveRequestError(409, 'CONFLICT'))).toBe(
      settingsRu.dataArchive.errorCodes.CONFLICT,
    );
    expect(dataArchiveErrorText(new DataArchiveRequestError(0, null))).toBe(
      settingsRu.dataArchive.errorCodes.NETWORK,
    );
    expect(dataArchiveErrorText(new Error('raw secret'))).toBe(settingsRu.dataArchive.errorFallback);
    expect(dataArchiveErrorText(new DataArchiveRequestError(500, 'SOMETHING_NEW'))).toBe(
      settingsRu.dataArchive.errorFallback,
    );
  });
});
