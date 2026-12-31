import { type Provider, type Signal, type WritableSignal, computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Me, Role } from '@malva/shared/contracts/user';
import { MeService } from '../../../core/services/me.service';

/** What the features read of `MeService`, with a role a spec can change. */
export class MeStub {
  readonly role: WritableSignal<Role | null>;
  readonly isDemo: WritableSignal<boolean> = signal<boolean>(false);
  readonly isOwner: Signal<boolean> = computed((): boolean => this.role() === 'owner');
  readonly canEdit: Signal<boolean> = computed(
    (): boolean => this.role() === 'owner' || this.role() === 'editor',
  );
  readonly navigable: Signal<boolean> = computed((): boolean => this.role() !== null);
  readonly me: Signal<Me | null> = computed((): Me => ({
    user: 'jane',
    database: 'configured',
    dataSource: 'postgres',
    role: this.role(),
    accessRequested: false,
  }));

  constructor(role: Role) {
    this.role = signal<Role | null>(role);
  }
}

export function provideMe(role: Role = 'owner'): Provider {
  return { provide: MeService, useFactory: (): MeStub => new MeStub(role) };
}

/** The stub {@link provideMe} registered. */
export function meStub(): MeStub {
  return TestBed.inject(MeService) as unknown as MeStub;
}
