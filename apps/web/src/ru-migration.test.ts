import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import baselineJson from './ru-baseline.json?raw';
import { ru } from './ru';
import { dashboardRu } from './dashboard-ru';
import { accountsRu } from './accounts-ru';
import { operationsRu } from './operations-ru';
import { calendarRu } from './calendar-ru';
import { analyticsRu } from './analytics-ru';
import { settingsRu } from './settings-ru';
import { cardRu } from './card-ru';
import { debtRu } from './debt-strategies-ru';
import { demoText } from './demo-ru';
import { amendmentsRu } from './loan-amendments-ru';
import { loanInputRu } from './loan-input-ru';
import { loanPaymentRu } from './loan-payment-ru';
import { loanPlanRu } from './loan-plan-ru';
import { prepaymentRu } from './loan-prepayment-ru';
import { navRu } from './navigation.ru';

type Baseline = {
  version: number;
  source: string;
  sourceSha256: string;
  generatedAt: string;
  entries: Record<string, unknown>;
  existing: Record<string, string[]>;
};

const baseline = JSON.parse(baselineJson) as Baseline;

type Leaf = { path: string; value: unknown };
type Dictionary = Record<string, unknown>;

function escapePointerSegment(segment: string) {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

function pointer(path: string[]) {
  return '/' + path.map(escapePointerSegment).join('/');
}

function leaves(value: unknown, path: string[] = [], out: Leaf[] = []): Leaf[] {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) leaves(child, [...path, key], out);
  } else {
    out.push({ path: pointer(path), value });
  }
  return out;
}

function sameLeaf(expected: unknown, actual: unknown) {
  if (Array.isArray(expected) || Array.isArray(actual)) {
    return (
      Array.isArray(expected) &&
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((value, index) => value === actual[index])
    );
  }
  return Object.is(expected, actual);
}

function collectLeaves(dictionaries: Record<string, Dictionary>) {
  const result = new Map<string, { dictionary: string; value: unknown }[]>();
  for (const [name, dictionary] of Object.entries(dictionaries)) {
    for (const leaf of leaves(dictionary)) {
      const matches = result.get(leaf.path) ?? [];
      matches.push({ dictionary: name, value: leaf.value });
      result.set(leaf.path, matches);
    }
  }
  return result;
}

const primaryDictionaries = {
  ru,
  dashboardRu,
  accountsRu,
  operationsRu,
  calendarRu,
  analyticsRu,
  settingsRu,
};
const reusedDictionaries = {
  cardRu,
  debtRu,
  demoText,
  amendmentsRu,
  loanInputRu,
  loanPaymentRu,
  loanPlanRu,
  prepaymentRu,
  navRu,
};

function collectAddedReusedLeaves() {
  const result = new Map<string, { dictionary: string; value: unknown }[]>();
  for (const [name, dictionary] of Object.entries(reusedDictionaries)) {
    const before = new Set(baseline.existing[name] ?? []);
    for (const leaf of leaves(dictionary)) {
      if (before.has(leaf.path)) continue;
      const matches = result.get(leaf.path) ?? [];
      matches.push({ dictionary: name, value: leaf.value });
      result.set(leaf.path, matches);
    }
  }
  return result;
}

describe('перенос строк ru.ts в локальные словари', () => {
  test('baseline содержит полный перечень путей и значений исходного ru.ts', () => {
    expect(baseline.version).toBe(1);
    expect(baseline.source).toBe('apps/web/src/ru.ts');
    expect(Object.keys(baseline.entries).length).toBe(1843);
    expect(baseline.entries['/formOptions']).toBe('Дополнительные параметры');
    expect(baseline.entries['/auditUi/actions/auth.login']).toBe('Вход в аккаунт');
    expect(baseline.entries['/scheduleDesc/weekdaysDative']).toEqual([
      'понедельникам',
      'вторникам',
      'средам',
      'четвергам',
      'пятницам',
      'субботам',
      'воскресеньям',
    ]);
    expect(baseline.entries['/overdueIncome']).toBe('Учитывать просроченные доходы в прогнозе');
    expect(baseline.entries['/loanDue']).toBe('Назначить возврат');
  });

  test('каждый старый путь однозначно сопоставлен словарю и значение не изменилось', () => {
    const primary = collectLeaves(primaryDictionaries);
    const addedReused = collectAddedReusedLeaves();
    const failures: string[] = [];

    for (const [path, expected] of Object.entries(baseline.entries)) {
      const matches = [...(primary.get(path) ?? []), ...(addedReused.get(path) ?? [])];
      if (matches.length !== 1) {
        const names = matches.map((match) => match.dictionary).join(', ');
        failures.push(
          matches.length === 0
            ? `${path}: путь пропал из общего и доменных словарей`
            : `${path}: неоднозначное соответствие (${names})`,
        );
        continue;
      }
      const match = matches[0]!;
      if (!sameLeaf(expected, match.value)) {
        failures.push(
          `${path}: значение изменилось в ${match.dictionary}; для смены подписи заведите новый ключ, а старое значение в ru-baseline.json оставьте`,
        );
      }
    }

    expect(failures).toEqual([]);
  });

  test('динамически выбираемые ключи находятся в словаре своего потока', () => {
    for (const key of ['overdueIncome', 'overdueExpense', 'forbidNegative'] as const) {
      expect(accountsRu[key]).toBe(baseline.entries['/' + key]);
    }
    for (const key of ['loanDue', 'loanReturn', 'loanWriteOff'] as const) {
      expect(accountsRu[key]).toBe(baseline.entries['/' + key]);
    }
    for (const key of ['overview', 'operations', 'analytics', 'forecast', 'accounts'] as const) {
      expect(ru[key]).toBe(baseline.entries['/' + key]);
    }
  });

  test('новые записи в существующих словарях соответствуют старым путям ru.ts', () => {
    const addedReused = collectAddedReusedLeaves();
    const preexisting = new Set(Object.values(baseline.existing).flat());
    for (const [path, matches] of addedReused) {
      const dictionaries = [...new Set(matches.map((match) => match.dictionary))].join(', ');
      const hint = `новый ключ в переиспользуемом словаре ${dictionaries}; новые строки добавляйте в основной словарь (ru.ts или доменный *-ru.ts потока), а reused-словари сохраняют только baseline-пути`;
      expect(Object.hasOwn(baseline.entries, path), `${path} (${dictionaries}): ${hint}`).toBe(true);
      expect(preexisting.has(path), `${path} (${dictionaries}): ${hint}`).toBe(false);
    }
  });
});

describe('граф импортов словарей', () => {
  const rawSources = import.meta.glob('./**/*.{ts,tsx}', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const sources = new Map<string, string>();
  for (const [key, source] of Object.entries(rawSources)) {
    sources.set(key.replace(/^\.\//, '').replaceAll('\\', '/'), source);
  }

  function normalizePath(value: string) {
    const parts: string[] = [];
    for (const part of value.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        parts.pop();
        continue;
      }
      parts.push(part);
    }
    return parts.join('/');
  }

  function resolveRelative(from: string, specifier: string) {
    if (!specifier.startsWith('.')) return null;
    const directory = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
    const base = normalizePath(directory ? directory + '/' + specifier : specifier);
    for (const candidate of [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx']) {
      if (sources.has(candidate)) return candidate;
    }
    return null;
  }

  function executableEdges(file: string, source: string) {
    const sf = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const edges: string[] = [];
    function add(specifier: string, typeOnly: boolean) {
      if (typeOnly) return;
      const target = resolveRelative(file, specifier);
      if (target) edges.push(target);
    }
    for (const statement of sf.statements) {
      if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const clause = statement.importClause;
        let typeOnly = false;
        if (clause?.isTypeOnly) typeOnly = true;
        else if (clause) {
          const hasDefault = Boolean(clause.name);
          const bindings = clause.namedBindings;
          const hasNamespace = Boolean(bindings && ts.isNamespaceImport(bindings));
          const hasValueNamed = Boolean(
            bindings && ts.isNamedImports(bindings) && bindings.elements.some((element) => !element.isTypeOnly),
          );
          if (!hasDefault && !hasNamespace && !hasValueNamed) typeOnly = true;
        }
        add(statement.moduleSpecifier.text, typeOnly);
      } else if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        let typeOnly = statement.isTypeOnly;
        if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
          const hasValue = statement.exportClause.elements.some((element) => !element.isTypeOnly);
          if (!hasValue) typeOnly = true;
        }
        add(statement.moduleSpecifier.text, typeOnly);
      }
    }
    return edges;
  }

  const graph = new Map<string, string[]>();
  for (const [file, source] of sources) graph.set(file, executableEdges(file, source));

  const dictionaryFiles = [...sources.keys()].filter((file) =>
    /(?:^|\/)(?:[a-z0-9-]+-ru|navigation\.ru|ru)\.ts$/.test(file),
  );

  test('в графе исполняемых импортов нет циклов с участием словарей', () => {
    expect(dictionaryFiles).toEqual(
      expect.arrayContaining([
        'ru.ts',
        'dashboard-ru.ts',
        'accounts-ru.ts',
        'operations-ru.ts',
        'calendar-ru.ts',
        'analytics-ru.ts',
        'settings-ru.ts',
      ]),
    );
    const cycles: string[] = [];
    for (const start of dictionaryFiles) {
      const active = new Set<string>();
      const path: string[] = [];
      function visit(file: string) {
        if (active.has(file)) {
          if (file === start) cycles.push([...path, file].join(' -> '));
          return;
        }
        active.add(file);
        path.push(file);
        for (const next of graph.get(file) ?? []) visit(next);
        path.pop();
        active.delete(file);
      }
      visit(start);
    }
    expect(cycles).toEqual([]);
  });

  test('словари не импортируют общие модули исполняемым импортом', () => {
    const violations = dictionaryFiles.flatMap((file) =>
      (graph.get(file) ?? [])
        .filter((target) => !dictionaryFiles.includes(target))
        .map((target) => `${file} -> ${target}`),
    );
    expect(violations).toEqual([]);
  });
});
