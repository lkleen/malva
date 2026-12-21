import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_DATA_FILE_NAME,
  demoDataFilePath,
  encodeDemoDataset,
  loadDemoDataset,
} from './demo-dataset';
import type { DemoDataset } from './demo-dataset';

const DATASET: DemoDataset = {
  generatedAt: '2026-11-06',
  accounts: [
    {
      id: 1,
      holder_name: 'Erika Mustermann',
      label: 'Girokonto',
      account_number: '1234567890',
      iban: 'DE02120300000000202051',
      bic: 'BYLADEM1001',
      currency: 'EUR',
      balance: 1520.5,
      category: null,
      balance_date: null,
      bank_connection_id: null,
      bank_account_number: null,
      bank_subaccount: null,
      type: null,
    },
  ],
  categories: [
    {
      id: 7,
      name: 'Lebensmittel',
      parent_id: null,
      number: null,
      pattern: 'REWE|EDEKA',
      is_regex: true,
      kind: 'expense',
      color: null,
      comment: null,
      account_id: null,
      account_category: null,
      skip_in_reports: false,
    },
  ],
  transactions: [
    {
      id: 100,
      account_id: 1,
      booking_date: '2026-11-06',
      value_date: '2026-11-06',
      amount: -42.17,
      balance: 1520.5,
      counterparty_name: 'REWE Markt',
      counterparty_name2: null,
      counterparty_account: null,
      counterparty_bank_code: null,
      purpose: 'Einkauf',
      booking_text: 'Lastschrift',
      transaction_code: '106',
      end_to_end_id: null,
      purpose_code: null,
      customer_reference: null,
      mandate_id: null,
      creditor_id: null,
      comment: null,
      category_id: 7,
      pending: false,
      bank_reference: null,
    },
  ],
  taxTags: [{ category_id: 7, code: 'St-0' }],
};

let dir: string;

function writeFile(content: Buffer): string {
  const path: string = join(dir, DEMO_DATA_FILE_NAME);
  writeFileSync(path, content);
  return path;
}

function writeJson(value: unknown): string {
  return writeFile(gzipSync(Buffer.from(JSON.stringify(value), 'utf8')));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'demo-dataset-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('demo dataset file', () => {
  it('round-trips through encodeDemoDataset and loadDemoDataset', () => {
    const path: string = writeFile(encodeDemoDataset(DATASET));

    expect(loadDemoDataset(path)).toEqual(DATASET);
  });

  it('lives in demo-data next to dist', () => {
    expect(demoDataFilePath()).toBe(join(__dirname, '..', '..', 'demo-data', DEMO_DATA_FILE_NAME));
  });

  it('throws for a file that is not gzipped', () => {
    const path: string = writeFile(Buffer.from(JSON.stringify(DATASET), 'utf8'));

    expect(() => loadDemoDataset(path)).toThrow();
  });

  it('throws for gzipped text that is not JSON', () => {
    const path: string = writeFile(gzipSync(Buffer.from('not json', 'utf8')));

    expect(() => loadDemoDataset(path)).toThrow();
  });

  it('throws for a missing file', () => {
    expect(() => loadDemoDataset(join(dir, 'missing.json.gz'))).toThrow();
  });

  it.each([
    ['an array', []],
    ['null', null],
    ['a missing generatedAt', { ...DATASET, generatedAt: undefined }],
    ['a generatedAt that is no date', { ...DATASET, generatedAt: '6.11.2026' }],
    ['a missing accounts array', { ...DATASET, accounts: undefined }],
    ['categories that are no array', { ...DATASET, categories: {} }],
    ['transactions that are no array', { ...DATASET, transactions: 'none' }],
    ['a missing taxTags array', { ...DATASET, taxTags: undefined }],
  ])('throws for %s', (_label: string, value: unknown) => {
    const path: string = writeJson(value);

    expect(() => loadDemoDataset(path)).toThrow('Demo data');
  });
});
