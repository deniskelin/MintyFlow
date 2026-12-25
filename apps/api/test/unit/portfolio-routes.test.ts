import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import { normalizePortfolioAudit } from '../../src/portfolio-audit.js';

const src = fileURLToPath(new URL('../../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'generated' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

function handlerDeclarations() {
  const write: { name: string; declared: boolean }[] = [];
  const preview: string[] = [];
  for (const file of sourceFiles(src)) {
    const text = readFileSync(file, 'utf8');
    if (
      !text.includes('PortfolioWrite') &&
      !text.includes('PortfolioTransaction') &&
      !text.includes('PortfolioPreview')
    )
      continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isMethodDeclaration(node)) {
        const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) : undefined;
        const names = (decorators ?? []).map((decorator) => {
          const expression = decorator.expression;
          return ts.isCallExpression(expression)
            ? expression.expression.getText(source)
            : expression.getText(source);
        });
        const name = `${file.slice(src.length + 1).replaceAll('\\', '/')}#${node.name.getText(source)}`;
        if (names.includes('PortfolioPreview')) preview.push(name);
        if (names.includes('PortfolioWrite') || names.includes('PortfolioTransaction')) {
          const body = node.body?.getText(source) ?? '';
          write.push({ name, declared: /declare(Audit|NoAudit)/.test(body) });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { write, preview };
}

describe('portfolio write seam invariants', () => {
  test('every mutating portfolio handler declares an audit event or explicit refusal', () => {
    const { write, preview } = handlerDeclarations();
    expect(write.length).toBeGreaterThan(30);
    expect(preview.length).toBeGreaterThanOrEqual(5);
    expect(write.filter((item) => !item.declared).map((item) => item.name)).toEqual([]);
    expect(preview).toEqual(
      expect.arrayContaining([
        expect.stringContaining('series/controller.ts#preview'),
        expect.stringContaining('credit/controller.ts#preview'),
      ]),
    );
  });

  test('portfolio audit metadata drops empty and forbidden keys and limits length', () => {
    const event = normalizePortfolioAudit({
      category: 'portfolio',
      action: 'category.create',
      metadata: {
        safe: 'ok',
        empty: '',
        missing: undefined,
        amount: '1000',
        comment: 'тайна',
        name: 'Секретное имя',
        password: 'secret',
        long: 'x'.repeat(300),
      },
    });
    expect(event.metadata).toEqual({ safe: 'ok', long: 'x'.repeat(200) });
    const empty = normalizePortfolioAudit({
      category: 'portfolio',
      action: 'category.create',
      metadata: { empty: '', missing: undefined },
    });
    expect(empty).not.toHaveProperty('metadata');
  });

  test('write protocol and audit declaration are owned by the write module', () => {
    const audit = readFileSync(join(src, 'portfolio-audit.ts'), 'utf8');
    expect(audit).not.toMatch(/routeEvent|request\.route|portfolioAudit\(/);
    const interceptor = readFileSync(join(src, 'portfolio-request-interceptor.ts'), 'utf8');
    expect(interceptor).not.toMatch(/\$transaction|beginSyncCommand|completeSyncCommand|actualizePlan|audit\(/);
    const plan = readFileSync(join(src, 'plan.ts'), 'utf8');
    expect(plan).not.toMatch(/writePortfolios|WriteAudit|isWriteAudit/);
  });
});
