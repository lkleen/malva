import { createColumnAccessorProxyFactory, getRawRow } from './column-accessor-proxy';
import type { ColumnAccessorProxyFactory } from './column-accessor-proxy';
import type { DataTableColDef } from './data-table.model';

interface Row {
  readonly id: number;
  readonly datum: string;
  readonly amount: number;
  category: string | null;
}

function row(overrides: Partial<Row> = {}): Row {
  return { id: 1, datum: '2026-01-15', amount: 5, category: null, ...overrides };
}

describe('createColumnAccessorProxyFactory', () => {
  it('forwards a non-filter key to the raw row', () => {
    const columns: DataTableColDef<Row, unknown>[] = [
      { colId: 'id', headerKey: 'table.pageReport' },
    ];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row({ id: 42 });

    expect(factory.getProxy(raw).id).toBe(42);
  });

  it("answers a filterable column's colId with its filterValueGetter", () => {
    const columns: DataTableColDef<Row, unknown>[] = [
      {
        colId: 'category',
        headerKey: 'table.pageReport',
        filterValueGetter: (r) => `filtered:${r.category ?? 'none'}`,
      },
    ];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row({ category: 'Groceries' });
    const proxy: Record<string, unknown> = factory.getProxy(raw) as unknown as Record<
      string,
      unknown
    >;

    expect(proxy['category']).toBe('filtered:Groceries');
  });

  it("defaults a date filter's value to a parsed Date, not the raw ISO string", () => {
    const columns: DataTableColDef<Row, unknown>[] = [
      { colId: 'datum', headerKey: 'table.pageReport', filter: 'date' },
    ];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row({ datum: '2026-03-15' });
    const proxy: Record<string, unknown> = factory.getProxy(raw) as unknown as Record<
      string,
      unknown
    >;

    const value: unknown = proxy['datum'];
    expect(value).toBeInstanceOf(Date);
    expect((value as Date).getFullYear()).toBe(2026);
    expect((value as Date).getMonth()).toBe(2);
    expect((value as Date).getDate()).toBe(15);
  });

  it('defaults a text/numeric filter to the same value Reflect.get would answer', () => {
    const columns: DataTableColDef<Row, unknown>[] = [
      { colId: 'amount', headerKey: 'table.pageReport', filter: 'numeric' },
    ];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row({ amount: 123.45 });
    const proxy: Record<string, unknown> = factory.getProxy(raw) as unknown as Record<
      string,
      unknown
    >;

    expect(proxy['amount']).toBe(123.45);
  });

  it('does not intercept a colId whose column has filter: false', () => {
    const columns: DataTableColDef<Row, unknown>[] = [
      {
        colId: 'category',
        headerKey: 'table.pageReport',
        filter: false,
        valueGetter: () => 'computed',
      },
    ];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row({ category: 'raw-value' });
    const proxy: Record<string, unknown> = factory.getProxy(raw) as unknown as Record<
      string,
      unknown
    >;

    // filter: false means the column never answers this key through the proxy — the raw field
    // passes through untouched, regardless of what valueGetter would have computed for display.
    expect(proxy['category']).toBe('raw-value');
  });

  it('caches one proxy per raw row, so identity is stable across repeated calls', () => {
    const columns: DataTableColDef<Row, unknown>[] = [];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row();

    expect(factory.getProxy(raw)).toBe(factory.getProxy(raw));
  });

  it('reads columns live, so a column added after the first proxy is still honoured', () => {
    let columns: DataTableColDef<Row, unknown>[] = [];
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => columns,
    );
    const raw: Row = row({ category: 'Groceries' });
    const proxy: Record<string, unknown> = factory.getProxy(raw) as unknown as Record<
      string,
      unknown
    >;

    expect(proxy['category']).toBe('Groceries');

    columns = [
      { colId: 'category', headerKey: 'table.pageReport', filterValueGetter: () => 'now-filtered' },
    ];
    expect(proxy['category']).toBe('now-filtered');
  });

  it('throws on set, defineProperty and deleteProperty', () => {
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => [],
    );
    const proxy: Record<string, unknown> = factory.getProxy(row()) as unknown as Record<
      string,
      unknown
    >;

    expect(() => {
      proxy['category'] = 'nope';
    }).toThrow();
    expect(() => {
      Object.defineProperty(proxy, 'category', { value: 'nope' });
    }).toThrow();
    expect(() => {
      delete proxy['category'];
    }).toThrow();
  });
});

describe('getRawRow', () => {
  it('unwraps a proxy back to the exact raw row object', () => {
    const factory: ColumnAccessorProxyFactory<Row> = createColumnAccessorProxyFactory<Row>(
      () => [],
    );
    const raw: Row = row();

    expect(getRawRow(factory.getProxy(raw))).toBe(raw);
  });

  it('returns a plain (never-proxied) row unchanged', () => {
    const raw: Row = row();

    expect(getRawRow(raw)).toBe(raw);
  });
});
