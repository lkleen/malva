import { describe, expect, it, vi } from 'vitest';
import type {
  BankAccountProposal,
  BankConnectionSettings,
  SyncRun,
} from '@malva/shared/contracts/bank-connections';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { PendingChallenge } from '../fints/fints-session';
import { BankConnectionServiceError } from './bank-connection-error';
import { ConnectionService } from './connection-service';
import type { ConnectionTarget } from './connection-service';
import type { EncryptedSecret } from '../db/credential-crypto';
import {
  CHECKING_KEY,
  DEPOT_KEY,
  PUSH_TAN,
  USER,
  VISA_KEY,
  bankScript,
  createHarness,
  gate,
  seedConnection,
} from './testing/fixtures';
import type { Harness } from './testing/fixtures';

type Gate = ReturnType<typeof gate>;
type SeededConnection = Awaited<ReturnType<typeof seedConnection>>;

const OFF: BankConnectionSettings = { sync_interval: 'off', tan_method: '902', tan_medium: null };

async function expectCode(action: () => Promise<unknown>, code: string): Promise<void> {
  await expect(action()).rejects.toSatisfy(
    (error: unknown): boolean => error instanceof BankConnectionServiceError && error.code === code,
  );
}

describe('ConnectionService', () => {
  it('serves TAN methods and account proposals from the stored banking information', async () => {
    const harness: Harness = await createHarness(bankScript());
    const { connectionId, checkingId, visaId } = await seedConnection(harness);
    const target: ConnectionTarget = { user: USER, connectionId };

    expect(
      (await harness.run(() => harness.connections.tanMethods(target))).map((method) => method.id),
    ).toEqual(['902', '921', '910']);
    const proposals: BankAccountProposal[] = await harness.run(() =>
      harness.connections.accountProposals(target),
    );
    expect(proposals.map((proposal) => [proposal.key, proposal.account_id])).toEqual([
      [CHECKING_KEY, checkingId],
      [VISA_KEY, visaId],
      [DEPOT_KEY, null],
    ]);
    await expectCode(
      () => harness.run(() => harness.connections.tanMethods({ user: USER, connectionId: 999 })),
      'not-found',
    );
  });

  it('updates settings, answering conflict, pin-required and unsupported-tan-method', async () => {
    const harness: Harness = await createHarness(bankScript());
    const withPin: SeededConnection = await seedConnection(harness);
    const withoutPin: SeededConnection = await seedConnection(harness, { pin: false });
    const update = (connectionId: number, next: BankConnectionSettings, expected = OFF) =>
      harness.run(() =>
        harness.connections.updateSettings({ user: USER, connectionId }, { expected, next }),
      );

    expect(
      await update(withPin.connectionId, {
        sync_interval: 'weekly',
        tan_method: PUSH_TAN.id,
        tan_medium: 'Phone',
      }),
    ).toMatchObject({ sync_interval: 'weekly', tan_method: '921', tan_medium: 'Phone' });
    await expectCode(() => update(withPin.connectionId, OFF), 'conflict');
    await expectCode(
      () => update(withoutPin.connectionId, { ...OFF, sync_interval: '6h' }),
      'pin-required',
    );
    await expectCode(
      () => update(withoutPin.connectionId, { ...OFF, tan_method: '910' }),
      'unsupported-tan-method',
    );
    await expectCode(
      () => update(withoutPin.connectionId, { ...OFF, tan_method: PUSH_TAN.id }),
      'unsupported-tan-method',
    );
  });

  it('stores a new PIN (lifting pin-rejected) and forgets it (automatic sync off)', async () => {
    const harness: Harness = await createHarness(bankScript());
    const { connectionId } = await seedConnection(harness, { pin: false });
    const target: ConnectionTarget = { user: USER, connectionId };
    await harness.run(() => harness.bankConnections.setPaused(connectionId, 'pin-rejected'));

    await harness.run(() => harness.connections.setPin(target, { pin: '99999' }));

    expect(await harness.run(() => harness.bankConnections.get(connectionId))).toMatchObject({
      has_pin: true,
      paused_reason: null,
    });
    const secret: EncryptedSecret | null = await harness.run(() =>
      harness.bankConnections.getPin(connectionId),
    );
    expect(secret === null ? null : harness.crypto.decrypt(secret)).toBe('99999');

    await harness.run(() =>
      harness.connections.updateSettings(target, {
        expected: OFF,
        next: { ...OFF, sync_interval: 'daily' },
      }),
    );
    await harness.run(() => harness.connections.forgetPin(target));
    expect(await harness.run(() => harness.bankConnections.get(connectionId))).toMatchObject({
      has_pin: false,
      sync_interval: 'off',
    });
  });

  it('replaces the links, and refuses while a sync runs', async () => {
    const held: Gate = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { getStatements: held.promise } }),
    );
    const { connectionId, checkingId, visaId } = await seedConnection(harness);
    const target: ConnectionTarget = { user: USER, connectionId };

    await harness.run(() =>
      harness.connections.updateLinks(target, {
        links: [
          { key: CHECKING_KEY, target: { kind: 'existing', account_id: checkingId } },
          { key: VISA_KEY, target: { kind: 'skip' } },
          { key: DEPOT_KEY, target: { kind: 'new', label: 'Depot', type: 'securities' } },
        ],
      }),
    );
    const accounts: AccountRow[] = await harness.run(() => harness.accounts.list());
    const linked: (string | null)[][] = accounts
      .filter((row) => row.bank_connection_id === connectionId)
      .map((row) => [row.label, row.bank_subaccount, row.type]);
    expect(linked).toEqual([
      ['Depot', '01', 'securities'],
      ['Giro', '00', null],
    ]);
    expect(accounts.find((row) => row.id === visaId)?.bank_connection_id).toBeNull();

    await harness.run(() => harness.sync.syncNow({ user: USER, connectionId, trigger: 'manual' }));
    await expectCode(
      () => harness.run(() => harness.connections.updateLinks(target, { links: [] })),
      'busy',
    );
    held.open();
    await vi.waitFor(async () =>
      expect(
        (await harness.run(() => harness.sync.state({ user: USER, connectionId }))).running,
      ).toBe(false),
    );
  });

  it('removes a connection, stopping a sync that waits for a TAN; accounts stay', async () => {
    const challenge: PendingChallenge = {
      kind: 'tan',
      message: 'Enter the TAN',
      image: null,
      pollDelayMs: null,
    };
    const harness: Harness = await createHarness(
      bankScript({ tans: { getStatements: { challenge } } }),
    );
    const { connectionId, checkingId } = await seedConnection(harness);
    const target: ConnectionTarget = { user: USER, connectionId };
    await harness.run(() => harness.sync.syncNow({ user: USER, connectionId, trigger: 'manual' }));
    await vi.waitFor(() =>
      expect(harness.registry.challenge(`${USER}:run:${connectionId}`)).not.toBeNull(),
    );

    await harness.run(() => harness.connections.remove(target));

    expect(await harness.run(() => harness.bankConnections.get(connectionId))).toBeNull();
    const runs: SyncRun[] = await harness.db.query<SyncRun>('SELECT * FROM sync_runs');
    expect(runs).toEqual([]);
    const accounts: AccountRow[] = await harness.run(() => harness.accounts.list());
    expect(accounts.find((row) => row.id === checkingId)?.bank_connection_id).toBeNull();
    await expectCode(() => harness.run(() => harness.connections.remove(target)), 'not-found');
  });

  it('refuses everything in demo mode', async () => {
    const harness: Harness = await createHarness(bankScript());
    const demo: ConnectionService = new ConnectionService({
      dataSource: 'demo',
      crypto: harness.crypto,
      accounts: harness.accounts,
      bankConnections: harness.bankConnections,
      sync: harness.sync,
    });

    await expectCode(
      () => harness.run(() => demo.tanMethods({ user: USER, connectionId: 1 })),
      'demo-mode',
    );
    await expectCode(
      () => harness.run(() => demo.remove({ user: USER, connectionId: 1 })),
      'demo-mode',
    );
  });
});
