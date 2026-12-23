import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LocaleService } from '../../../core/services/locale.service';
import { TRACE_ID_A } from '../../../core/utils/testing/traced-response';
import { TraceIdComponent } from './trace-id.component';

describe('TraceIdComponent', () => {
  let fixture: ComponentFixture<TraceIdComponent>;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    fixture = TestBed.createComponent(TraceIdComponent);
    el = fixture.nativeElement;
  });

  function show(traceId: string | null): void {
    fixture.componentRef.setInput('traceId', traceId);
    fixture.detectChanges();
  }

  it('shows the full id with a translated label', () => {
    show(TRACE_ID_A);
    expect(el.textContent?.trim()).toBe(`Trace ID: ${TRACE_ID_A}`);
    expect(el.querySelector('.trace-id__value')?.textContent).toBe(TRACE_ID_A);

    TestBed.inject(LocaleService).locale.set('de');
    fixture.detectChanges();
    expect(el.textContent?.trim()).toBe(`Trace-ID: ${TRACE_ID_A}`);
  });

  it('renders nothing without an id', () => {
    show(null);
    expect(el.textContent?.trim()).toBe('');
    expect(el.querySelector('.trace-id')).toBeNull();
  });
});
