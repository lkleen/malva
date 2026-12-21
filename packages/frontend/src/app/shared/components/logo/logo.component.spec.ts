import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LogoComponent } from './logo.component';

describe('LogoComponent', () => {
  let component: LogoComponent;
  let fixture: ComponentFixture<LogoComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LogoComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(LogoComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should default to md size', () => {
    expect(component.size()).toBe('md');
  });

  it('should default to showing wordmark', () => {
    expect(component.wordmark()).toBe(true);
  });

  it('should apply size class based on input', () => {
    fixture.componentRef.setInput('size', 'sm');
    fixture.detectChanges();
    const logoEl: HTMLElement | null = fixture.nativeElement.querySelector('.logo');
    expect(logoEl?.classList.contains('logo--sm')).toBe(true);
    expect(logoEl?.classList.contains('logo--md')).toBe(false);
  });

  it('should hide wordmark when input is false', () => {
    fixture.componentRef.setInput('wordmark', false);
    fixture.detectChanges();
    const wordmark: HTMLElement | null = fixture.nativeElement.querySelector('.logo__wordmark');
    expect(wordmark).toBeNull();
  });

  it('should show wordmark when input is true', () => {
    fixture.componentRef.setInput('wordmark', true);
    fixture.detectChanges();
    const wordmark: HTMLElement | null = fixture.nativeElement.querySelector('.logo__wordmark');
    expect(wordmark).not.toBeNull();
    expect(wordmark?.textContent).toBe('Malva');
  });

  it('should mark SVG as aria-hidden', () => {
    const svg: HTMLElement | null = fixture.nativeElement.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });
});
