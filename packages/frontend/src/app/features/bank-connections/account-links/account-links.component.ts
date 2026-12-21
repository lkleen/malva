import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import type {
  BankAccountLinkRequest,
  BankAccountLinkTarget,
  BankAccountProposal,
} from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { ACCOUNT_TYPE_LABEL_KEYS } from '../account-types';

/** `<select>` values of the target choice; an existing account is `account:<id>`. */
const NEW: string = 'new';
const SKIP: string = 'skip';
const ACCOUNT_PREFIX: string = 'account:';
/** The type `<select>` value for "not set". */
const UNSET: string = '';

/**
 * The links a list of bank accounts starts with: a matched account stays linked, an unmatched one
 * becomes a new account with the suggested type. Accounts Malva cannot sync get no link (skipped).
 */
export function defaultLinks(
  proposals: readonly BankAccountProposal[],
): readonly BankAccountLinkRequest[] {
  return proposals
    .filter((proposal: BankAccountProposal): boolean => proposal.syncable)
    .map((proposal: BankAccountProposal): BankAccountLinkRequest => ({
      key: proposal.key,
      target:
        proposal.account_id === null
          ? { kind: 'new', label: null, type: proposal.suggested_type }
          : { kind: 'existing', account_id: proposal.account_id },
    }));
}

/** The Malva accounts that more than one bank account is linked to. */
export function duplicateTargets(links: readonly BankAccountLinkRequest[]): ReadonlySet<number> {
  const seen: Set<number> = new Set<number>();
  const duplicates: Set<number> = new Set<number>();
  for (const link of links) {
    if (link.target.kind !== 'existing') continue;
    if (seen.has(link.target.account_id)) duplicates.add(link.target.account_id);
    seen.add(link.target.account_id);
  }
  return duplicates;
}

/** How a bank account is shown: its product name, else its account number. */
export function proposalName(proposal: BankAccountProposal): string {
  return proposal.name ?? proposal.account_number;
}

/**
 * The bank accounts of a login with, per account, what it syncs into: an existing Malva account,
 * a new one (with a type, preset to the suggestion) or nothing. Used by step 4 of the setup wizard
 * and by the connection settings. Accounts Malva cannot sync are listed without a choice.
 */
@Component({
  selector: 'app-account-links',
  templateUrl: './account-links.component.html',
  styleUrl: './account-links.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountLinksComponent {
  protected readonly i18n = inject(TranslationService);

  readonly proposals = input.required<readonly BankAccountProposal[]>();
  /** The Malva accounts a bank account may be linked to. */
  readonly accounts = input.required<readonly AccountRow[]>();
  readonly links = model.required<readonly BankAccountLinkRequest[]>();

  protected readonly newValue: string = NEW;
  protected readonly skipValue: string = SKIP;
  protected readonly unset: string = UNSET;
  protected readonly accountTypes: readonly AccountType[] = Object.keys(
    ACCOUNT_TYPE_LABEL_KEYS,
  ) as AccountType[];
  protected readonly typeLabelKeys: Record<AccountType, TranslationKey> = ACCOUNT_TYPE_LABEL_KEYS;
  protected readonly accountLabel: typeof accountLabel = accountLabel;
  protected readonly proposalName: typeof proposalName = proposalName;

  private readonly byKey = computed<ReadonlyMap<string, BankAccountLinkTarget>>(
    () =>
      new Map<string, BankAccountLinkTarget>(
        this.links().map((link: BankAccountLinkRequest): [string, BankAccountLinkTarget] => [
          link.key,
          link.target,
        ]),
      ),
  );
  protected readonly duplicates = computed<ReadonlySet<number>>(() =>
    duplicateTargets(this.links()),
  );

  protected target(proposal: BankAccountProposal): BankAccountLinkTarget {
    return this.byKey().get(proposal.key) ?? { kind: 'skip' };
  }

  protected choiceOf(proposal: BankAccountProposal): string {
    const target: BankAccountLinkTarget = this.target(proposal);
    if (target.kind === 'existing') return `${ACCOUNT_PREFIX}${target.account_id}`;
    return target.kind === 'new' ? NEW : SKIP;
  }

  protected accountValue(account: AccountRow): string {
    return `${ACCOUNT_PREFIX}${account.id}`;
  }

  protected newType(proposal: BankAccountProposal): string {
    const target: BankAccountLinkTarget = this.target(proposal);
    return target.kind === 'new' ? (target.type ?? UNSET) : UNSET;
  }

  protected isDuplicate(proposal: BankAccountProposal): boolean {
    const target: BankAccountLinkTarget = this.target(proposal);
    return target.kind === 'existing' && this.duplicates().has(target.account_id);
  }

  protected onChoice(proposal: BankAccountProposal, event: Event): void {
    const value: string = this.valueOf(event);
    let target: BankAccountLinkTarget;
    if (value === SKIP) target = { kind: 'skip' };
    else if (value === NEW) target = { kind: 'new', label: null, type: proposal.suggested_type };
    else if (value.startsWith(ACCOUNT_PREFIX)) {
      target = { kind: 'existing', account_id: Number(value.slice(ACCOUNT_PREFIX.length)) };
    } else throw new Error(`unknown link choice "${value}"`);
    this.setTarget(proposal.key, target);
  }

  protected onType(proposal: BankAccountProposal, event: Event): void {
    const value: string = this.valueOf(event);
    const type: AccountType | null = value === UNSET ? null : (value as AccountType);
    this.setTarget(proposal.key, { kind: 'new', label: null, type });
  }

  private setTarget(key: string, target: BankAccountLinkTarget): void {
    const others: readonly BankAccountLinkRequest[] = this.links().filter(
      (link: BankAccountLinkRequest): boolean => link.key !== key,
    );
    // Keep the bank's order, so the request lists the accounts as the bank reports them.
    const order: readonly string[] = this.proposals().map((p: BankAccountProposal) => p.key);
    this.links.set(
      [...others, { key, target }].sort(
        (a: BankAccountLinkRequest, b: BankAccountLinkRequest): number =>
          order.indexOf(a.key) - order.indexOf(b.key),
      ),
    );
  }

  private valueOf(event: Event): string {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLSelectElement)) throw new Error('expected a select event');
    return target.value;
  }
}
