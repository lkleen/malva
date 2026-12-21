import { describe, expect, it } from 'vitest';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { FintsBankAccount } from '../fints/fints-session';
import type { BankAccountProposal } from '@malva/shared/contracts/bank-connections';
import {
  bankAccountKey,
  buildProposals,
  dedupeBankAccounts,
  suggestAccountType,
} from './account-proposals';
import { CHECKING, DEPOT, MALVA_ACCOUNT, VISA } from './testing/fixtures';

function malva(id: number, overrides: Partial<AccountRow>): AccountRow {
  return { ...MALVA_ACCOUNT, id, ...overrides };
}

describe('account proposals', () => {
  it('keys accounts by number and sub-account', () => {
    expect(bankAccountKey(CHECKING)).toBe('1234567/00');
    expect(bankAccountKey(VISA)).toBe('4871780012345678/');
  });

  it('lists an account the bank reports twice once, keeping an IBAN a later entry has', () => {
    const withIban: FintsBankAccount = { ...VISA, iban: 'DE00VISA' };

    expect(dedupeBankAccounts([CHECKING, VISA, withIban, DEPOT])).toEqual([
      CHECKING,
      { ...VISA, iban: 'DE00VISA' },
      DEPOT,
    ]);
  });

  it('suggests the reported kind, a credit card for card numbers or names, else nothing', () => {
    expect(suggestAccountType({ ...CHECKING, kind: 'savings' })).toBe('savings');
    expect(suggestAccountType({ ...DEPOT, kind: 'securities' })).toBe('securities');
    expect(suggestAccountType({ ...VISA, kind: 'credit_card' })).toBe('credit_card');
    expect(suggestAccountType(VISA)).toBe('credit_card');
    expect(suggestAccountType({ ...VISA, accountNumber: '4871 78XX XXXX 5678', name: null })).toBe(
      'credit_card',
    );
    expect(suggestAccountType({ ...CHECKING, accountNumber: '99', name: 'Mastercard Gold' })).toBe(
      'credit_card',
    );
    expect(suggestAccountType(CHECKING)).toBeNull();
    expect(suggestAccountType(DEPOT)).toBeNull();
  });

  it('matches by link, then IBAN, then account number, each Malva account once', () => {
    const proposals: BankAccountProposal[] = buildProposals({
      accounts: [CHECKING, VISA, VISA, DEPOT],
      malvaAccounts: [
        // Same number as checking and Depot, no IBAN: taken by the Depot, since checking's IBAN wins.
        malva(1, { iban: null, account_number: '01234567' }),
        malva(2, { iban: 'de02 1203 0000 0000 2020 51', account_number: 'x' }),
        malva(3, {
          iban: null,
          account_number: 'y',
          bank_connection_id: 7,
          bank_account_number: VISA.accountNumber,
          bank_subaccount: null,
        }),
      ],
      connectionId: 7,
    });

    expect(proposals.map((proposal) => [proposal.key, proposal.account_id])).toEqual([
      ['1234567/00', 2],
      ['4871780012345678/', 3],
      ['1234567/01', 1],
    ]);
    expect(proposals[2]).toMatchObject({ syncable: false, suggested_type: null, iban: null });
  });

  it('never proposes an account linked to another connection', () => {
    const proposals: BankAccountProposal[] = buildProposals({
      accounts: [CHECKING],
      malvaAccounts: [
        malva(1, { bank_connection_id: 3, bank_account_number: '1234567', bank_subaccount: '00' }),
      ],
      connectionId: null,
    });

    expect(proposals[0]?.account_id).toBeNull();
  });
});
