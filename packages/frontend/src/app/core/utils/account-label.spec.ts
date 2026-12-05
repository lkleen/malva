import { accountLabel } from './account-label';

describe('accountLabel', () => {
  it('prefers the account label', () => {
    expect(accountLabel({ label: 'Checking', holder_name: 'Jane Doe' })).toBe('Checking');
  });

  it('falls back to the holder when the account has no label', () => {
    expect(accountLabel({ label: null, holder_name: 'Jane Doe' })).toBe('Jane Doe');
  });
});
