import {
  Injectable,
  computed,
  inject,
  signal,
  type Signal,
  type WritableSignal,
} from '@angular/core';
import { Subscription, type Observable } from 'rxjs';
import { requestFailureOf, type RequestFailure } from '../utils/trace-id';
import { TaxSectionsService } from './tax-sections.service';
import { TaxTagsService } from './tax-tags.service';

/**
 * Loads the tax tags and sections for whichever view needs them first, and keeps the failure for
 * every view that waits for them. A view calls `ensureLoaded()` when it opens, so opening it again
 * is the retry.
 */
@Injectable({ providedIn: 'root' })
export class TaxDataService {
  private readonly taxTags: TaxTagsService = inject(TaxTagsService);
  private readonly taxSections: TaxSectionsService = inject(TaxSectionsService);
  private readonly tagsFailure = signal<RequestFailure | null>(null);
  private readonly sectionsFailure = signal<RequestFailure | null>(null);
  private tagsRequest: Subscription = Subscription.EMPTY;
  private sectionsRequest: Subscription = Subscription.EMPTY;

  /** The last load of the tags failed. */
  readonly tagsError: Signal<RequestFailure | null> = this.tagsFailure.asReadonly();
  /** The last load of the sections failed. */
  readonly sectionsError: Signal<RequestFailure | null> = this.sectionsFailure.asReadonly();
  /** Either failed. */
  readonly error: Signal<RequestFailure | null> = computed(
    (): RequestFailure | null => this.sectionsFailure() ?? this.tagsFailure(),
  );

  /** Requests what is neither loaded nor on its way. */
  ensureLoaded(): void {
    if (this.taxTags.tags() === null && this.tagsRequest.closed) this.reloadTags();
    if (this.taxSections.sections() === null && this.sectionsRequest.closed) {
      this.sectionsRequest = this.run(this.taxSections.load(), this.sectionsFailure);
    }
  }

  /** Fetches the tags again; replaces a request on its way, whose answer may already be stale. */
  reloadTags(): void {
    this.tagsRequest.unsubscribe();
    this.tagsRequest = this.run(this.taxTags.load(), this.tagsFailure);
  }

  private run(
    request: Observable<void>,
    failure: WritableSignal<RequestFailure | null>,
  ): Subscription {
    failure.set(null);
    return request.subscribe({
      error: (cause: unknown): void => failure.set(requestFailureOf(cause)),
    });
  }
}
