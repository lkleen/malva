import type {
  StatementFile,
  StatementImportResult,
  StatementPreviewResponse,
  StatementSummary,
  StatementTargetAccount,
} from '@malva/shared/contracts/statements';
import type { DataSource } from '../config/config';
import { getDb } from '../db/database';
import type { Db } from '../db/database';
import { whileBusy } from '../db/activity';
import { StatementError } from './statement';
import type { ParsedStatement } from './statement';
import { mergeStatement } from './statement-merge';
import type { MergeCounts } from './statement-merge';

export interface StatementServiceDeps {
  readonly dataSource: DataSource;
  /** Reads one file; throws `StatementError` when it cannot. Production: `parseCamt`. */
  readonly parse: (file: StatementFile) => ParsedStatement[];
}

/** One statement of the upload, with the file it came from. */
interface FileStatement {
  readonly file: string;
  readonly statement: ParsedStatement;
}

/** The account a statement resolved to, before anything was created. */
type ResolvedAccount =
  { readonly kind: 'existing'; readonly id: number } | { readonly kind: 'none' };

/**
 * The Malva account of a statement IBAN: accounts whose IBAN, upper case without spaces, equals
 * `statement.account.iban`. Throws `ambiguous-account` when several match.
 */
async function resolveAccount(db: Db, item: FileStatement): Promise<ResolvedAccount> {
  const rows: { id: number }[] = await db.query<{ id: number }>(
    `SELECT id FROM accounts WHERE upper(replace(iban, ' ', '')) = $1 ORDER BY id`,
    [item.statement.account.iban],
  );
  const first: { id: number } | undefined = rows[0];
  if (first === undefined) return { kind: 'none' };
  if (rows.length > 1) {
    throw new StatementError(
      'ambiguous-account',
      item.file,
      `${rows.length} accounts have the IBAN ${item.statement.account.iban}`,
    );
  }
  return { kind: 'existing', id: first.id };
}

/** Creates the account of a statement whose IBAN Malva does not know; returns its id. */
async function createAccount(tx: Db, statement: ParsedStatement): Promise<number> {
  const { iban, bic, holderName, currency } = statement.account;
  const rows: { id: number }[] = await tx.query<{ id: number }>(
    `INSERT INTO accounts
       (holder_name, label, account_number, iban, bic, currency, balance, balance_date, category)
     VALUES ($1, NULL, $2, $2, $3, $4, NULL, NULL, NULL)
     RETURNING id`,
    [holderName ?? '', iban, bic, currency],
  );
  const id: number | undefined = rows[0]?.id;
  if (id === undefined) throw new Error('Creating the account of a statement returned no id');
  return id;
}

function summaryOf(
  item: FileStatement,
  account: StatementTargetAccount,
  counts: MergeCounts,
): StatementSummary {
  const { statement } = item;
  return {
    file: item.file,
    iban: statement.account.iban,
    account,
    kind: statement.kind,
    from: statement.from,
    to: statement.to,
    ...counts,
  };
}

/**
 * Thrown inside the preview's transaction once the result is collected, so the transaction rolls
 * back; never leaves `preview`.
 */
class PreviewRollback extends Error {
  constructor(readonly result: StatementImportResult) {
    super('Preview: roll back');
    this.name = 'PreviewRollback';
  }
}

/**
 * Imports CAMT statements into the finance database, which may already hold data. Runs in the user
 * context set by the finance-db middleware (`getDb()`). Imports of several users at once run one
 * after the other: the table locks of `writeStatements` serialize them.
 */
export class StatementService {
  constructor(private readonly deps: StatementServiceDeps) {}

  /**
   * What `importFiles` would do with `files`: the very same import, run in a transaction that is
   * rolled back, so the counts are exact (also for statements overlapping each other) and nothing
   * stays written. Not marked busy: it changes nothing. It takes the same table locks, so it waits
   * for a running import and an import waits for it.
   *
   * @throws StatementError `demo-mode`, a file's parse error, or `ambiguous-account`.
   */
  async preview(files: readonly StatementFile[]): Promise<StatementPreviewResponse> {
    const items: FileStatement[] = this.parseAll(files);
    try {
      await getDb().transaction(async (tx: Db): Promise<never> => {
        throw new PreviewRollback(await writeStatements(tx, items));
      });
    } catch (error: unknown) {
      if (error instanceof PreviewRollback) return { statements: error.result.statements };
      throw error;
    }
    throw new Error('The preview transaction committed instead of rolling back');
  }

  /**
   * Imports `files` in one transaction, all or nothing: statements in file order, then document
   * order. A statement whose IBAN Malva does not know creates the account (once per IBAN); its
   * summaries report `{ kind: 'create' }`.
   *
   * @throws StatementError `demo-mode`, a file's parse error, or `ambiguous-account`.
   * @throws BusyError while a reconfiguration runs.
   */
  async importFiles(files: readonly StatementFile[]): Promise<StatementImportResult> {
    const items: FileStatement[] = this.parseAll(files);
    const db: Db = getDb();
    return whileBusy(() =>
      db.transaction((tx: Db): Promise<StatementImportResult> => writeStatements(tx, items)),
    );
  }

  /** Refuses the demo data, then parses every file before anything is read or written. */
  private parseAll(files: readonly StatementFile[]): FileStatement[] {
    if (this.deps.dataSource === 'demo') {
      throw new StatementError('demo-mode', null, 'The demo data cannot import statements');
    }
    return files.flatMap((file: StatementFile): FileStatement[] =>
      this.deps
        .parse(file)
        .map((statement: ParsedStatement): FileStatement => ({ file: file.name, statement })),
    );
  }
}

/** Writes `items` inside the open transaction `tx`. */
async function writeStatements(
  tx: Db,
  items: readonly FileStatement[],
): Promise<StatementImportResult> {
  // Both tables, in the order every writer takes them: a concurrent import waits here, so it
  // neither creates a second account for the same new IBAN nor reads rows this one is inserting.
  await tx.execute('LOCK TABLE accounts, transactions IN SHARE ROW EXCLUSIVE MODE');
  const created: Map<string, number> = new Map<string, number>();
  const statements: StatementSummary[] = [];
  for (const item of items) {
    const iban: string = item.statement.account.iban;
    let accountId: number | undefined = created.get(iban);
    let account: StatementTargetAccount = { kind: 'create' };
    if (accountId === undefined) {
      const resolved: ResolvedAccount = await resolveAccount(tx, item);
      if (resolved.kind === 'existing') {
        accountId = resolved.id;
        account = resolved;
      } else {
        accountId = await createAccount(tx, item.statement);
        created.set(iban, accountId);
      }
    }
    const counts: MergeCounts = await mergeStatement(tx, { accountId, statement: item.statement });
    statements.push(summaryOf(item, account, counts));
  }
  return { statements, createdAccounts: created.size };
}
