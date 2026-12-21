import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

/** Retention, size cap and folder name as named in the project's logging-project skill. */
export const LOG_RETENTION_DAYS: number = 14;
export const LOG_MAX_TOTAL_BYTES: number = 50 * 1024 * 1024;
export const LOG_DIR_NAME: string = 'logs';

const FILE_PATTERN: RegExp = /^malva-(\d{4}-\d{2}-\d{2})\.log$/;
const DAY_MS: number = 24 * 60 * 60 * 1000;

export interface LogFilesParams {
  dir: string;
  now: () => Date;
  /** Override for tests; defaults to LOG_RETENTION_DAYS. */
  retentionDays?: number;
  /** Override for tests; defaults to LOG_MAX_TOTAL_BYTES. */
  maxTotalBytes?: number;
}

interface LogFileEntry {
  name: string;
  date: string;
  size: number;
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Daily log files (`malva-YYYY-MM-DD.log`, UTC) with age and total-size pruning. */
export class LogFiles {
  private readonly dir: string;
  private readonly now: () => Date;
  private readonly retentionDays: number;
  private readonly maxTotalBytes: number;
  private currentDate: string;

  constructor(params: LogFilesParams) {
    this.dir = params.dir;
    this.now = params.now;
    this.retentionDays = params.retentionDays ?? LOG_RETENTION_DAYS;
    this.maxTotalBytes = params.maxTotalBytes ?? LOG_MAX_TOTAL_BYTES;
    mkdirSync(this.dir, { recursive: true });
    this.currentDate = this.dateOf(this.now());
    this.prune();
  }

  write(line: string): void {
    const date: string = this.dateOf(this.now());
    if (date !== this.currentDate) {
      this.currentDate = date;
      this.prune();
    }
    appendFileSync(join(this.dir, `malva-${date}.log`), `${line}\n`);
  }

  prune(): void {
    const cutoff: string = this.dateOf(
      new Date(this.now().getTime() - this.retentionDays * DAY_MS),
    );
    const today: string = this.dateOf(this.now());
    let entries: LogFileEntry[] = this.list();
    for (const entry of entries) {
      if (entry.date < cutoff) this.remove(entry.name);
    }
    entries = entries.filter((entry: LogFileEntry) => entry.date >= cutoff);
    let total: number = entries.reduce((sum: number, entry: LogFileEntry) => sum + entry.size, 0);
    for (const entry of entries) {
      if (total <= this.maxTotalBytes) break;
      if (entry.date === today) continue;
      this.remove(entry.name);
      total -= entry.size;
    }
  }

  private dateOf(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /** Matching files, oldest first; files that vanish meanwhile are skipped. */
  private list(): LogFileEntry[] {
    const entries: LogFileEntry[] = [];
    for (const name of readdirSync(this.dir)) {
      const match: RegExpMatchArray | null = FILE_PATTERN.exec(name);
      if (!match) continue;
      try {
        entries.push({ name, date: match[1], size: statSync(join(this.dir, name)).size });
      } catch (error) {
        if (!isEnoent(error)) throw error;
      }
    }
    return entries.sort((a: LogFileEntry, b: LogFileEntry) => a.date.localeCompare(b.date));
  }

  private remove(name: string): void {
    try {
      unlinkSync(join(this.dir, name));
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }
  }
}
