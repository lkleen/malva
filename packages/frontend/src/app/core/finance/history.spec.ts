import { transaction } from '../../features/transactions/testing/transaction-fixture';
import { type HistoryBucket, historyBuckets } from './history';

const TODAY = '2026-12-25';
const booked = (booking_date: string, amount = 1) => transaction({ booking_date, amount });

function keys(buckets: readonly HistoryBucket[]): string[] {
  return buckets.map((bucket: HistoryBucket): string => bucket.key);
}

describe('historyBuckets', () => {
  const years = [booked('2020-03-05'), booked('2026-12-20')];

  it('shows a year up to the end of a short period and marks the period', () => {
    const buckets = historyBuckets({
      transactions: years,
      range: { from: '2026-09-01', to: '2026-09-30' },
      today: TODAY,
    });
    expect(keys(buckets)).toHaveLength(12);
    expect(keys(buckets)[0]).toBe('2025-10');
    expect(buckets.filter((bucket) => bucket.inPeriod).map((bucket) => bucket.key)).toEqual([
      '2026-09',
    ]);
  });

  it('shows the whole period when it is longer than a year', () => {
    const buckets = historyBuckets({
      transactions: years,
      range: { from: '2025-01-01', to: '2026-06-30' },
      today: TODAY,
    });
    expect(keys(buckets)).toHaveLength(18);
    expect(buckets.every((bucket) => bucket.inPeriod)).toBe(true);
  });

  it('changes to years when there would be too many months', () => {
    const buckets = historyBuckets({ transactions: years, range: null, today: TODAY });
    expect(keys(buckets)).toEqual(['2020', '2021', '2022', '2023', '2024', '2025', '2026']);
    expect(buckets[0].income).toBe(1);
  });

  it('sums income and expenses apart', () => {
    const [bucket] = historyBuckets({
      transactions: [
        booked('2026-12-01', 100),
        booked('2026-12-31', -30),
        booked('2026-12-02', -5),
      ],
      range: null,
      today: TODAY,
    });
    expect(bucket).toEqual({ key: '2026-12', income: 100, expenses: 35, inPeriod: true });
  });

  it('starts with the first transaction and ends today, not with the end of the year', () => {
    const buckets = historyBuckets({
      transactions: [booked('2026-02-10')],
      range: { from: '2026-01-01', to: '2026-12-31' },
      today: '2026-04-15',
    });
    expect(keys(buckets)).toEqual(['2026-02', '2026-03', '2026-04']);
  });

  it('has nothing to show without transactions or before the first one', () => {
    expect(historyBuckets({ transactions: [], range: null, today: TODAY })).toEqual([]);
    expect(
      historyBuckets({
        transactions: years,
        range: { from: '2010-01-01', to: '2010-12-31' },
        today: TODAY,
      }),
    ).toEqual([]);
  });
});
