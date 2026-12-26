import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import {
  assignCategories,
  compileCategory,
  matchesCategory,
  type CategoryAssignment,
} from '../../../core/utils/category-matching';
import type { CategoryEditSource } from '../category-form/category-form.model';

export type PreviewStatus = 'assignedHere' | 'storedHere' | 'storedElsewhere' | 'claimed';

/** A transaction the draft pattern matches, and what becomes of it. */
export interface PreviewRow {
  readonly transaction: TransactionRow;
  readonly status: PreviewStatus;
  /** The other category's path for `storedElsewhere` and `claimed`; else `null`. */
  readonly otherPath: string | null;
}

export type Preview =
  | { readonly kind: 'ready'; readonly rows: readonly PreviewRow[] }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'noPattern' };

/** What becomes of the transactions if the category were stored like `draft`. */
export function matchesOf(draft: CategoryRow, source: CategoryEditSource): Preview {
  const compiled: ReturnType<typeof compileCategory> = compileCategory(draft);
  if ('invalid' in compiled) return { kind: 'invalid' };
  if (draft.pattern === null) return { kind: 'noPattern' };
  const accountsById: ReadonlyMap<number, AccountRow> = source.accountsById();
  const hits: TransactionRow[] = source.transactions().filter((t: TransactionRow) => {
    const account: AccountRow | undefined = accountsById.get(t.account_id);
    if (!account) throw new Error(`account ${t.account_id} of transaction ${t.id} is not loaded`);
    return matchesCategory(compiled, t, account);
  });
  const categories: CategoryRow[] = [
    ...source.categories().filter((c: CategoryRow) => c.id !== draft.id),
    draft,
  ];
  const assignment: CategoryAssignment = assignCategories({
    transactions: hits,
    categories,
    accountsById,
  });
  const paths: ReadonlyMap<number, string> = source.categoryPathsById();
  const pathOf = (id: number): string => paths.get(id) ?? String(id);
  const rows: PreviewRow[] = hits.map((transaction: TransactionRow): PreviewRow => {
    if (transaction.category_id !== null) {
      return transaction.category_id === draft.id
        ? { transaction, status: 'storedHere', otherPath: null }
        : {
            transaction,
            status: 'storedElsewhere',
            otherPath: pathOf(transaction.category_id),
          };
    }
    const assigned: CategoryRow | null | undefined = assignment.byTransactionId.get(transaction.id);
    if (!assigned) throw new Error(`transaction ${transaction.id} matched but was not assigned`);
    return assigned.id === draft.id
      ? { transaction, status: 'assignedHere', otherPath: null }
      : { transaction, status: 'claimed', otherPath: pathOf(assigned.id) };
  });
  return { kind: 'ready', rows };
}
