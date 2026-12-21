import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MockInstance } from 'vitest';
import { MeService } from '../../../core/services/me.service';
import { FullPageLoadService } from '../full-page-load.service';
import { ImportTabComponent } from './import-tab.component';

describe('ImportTabComponent', () => {
  function create(isDemo: boolean) {
    TestBed.configureTestingModule({
      imports: [ImportTabComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: MeService, useValue: { isDemo: signal(isDemo), isLocal: signal(true) } },
      ],
    });
    const fixture: ComponentFixture<ImportTabComponent> =
      TestBed.createComponent(ImportTabComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('shows only a notice in demo mode', () => {
    const fixture: ComponentFixture<ImportTabComponent> = create(true);
    expect(fixture.nativeElement.querySelector('app-hibiscus-import')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('demo');
  });

  it('loads the overview as a full page after the import', () => {
    const fixture: ComponentFixture<ImportTabComponent> = create(false);
    const load: MockInstance<FullPageLoadService['load']> = vi
      .spyOn(TestBed.inject(FullPageLoadService), 'load')
      .mockImplementation(() => undefined);
    TestBed.inject(HttpTestingController).match(() => true);
    (fixture.componentInstance as unknown as { toOverview(): void }).toOverview();
    expect(load).toHaveBeenCalledWith('/en/overview');
  });
});
