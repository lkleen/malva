import { afterEach, describe, expect, it } from 'vitest';
import { formatAllowedDbHost, isDbHostAllowed, loadConfig } from './config';
import type { AllowedDbHost, Config, LocalConfig, PostgresConfig } from './config';

const BASE_ENV: Record<string, string> = {
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_NAME: 'malva',
  DB_USER: 'malva',
  DB_PASSWORD: 'password',
  PORT: '3000',
  LOG_LEVEL: 'info',
  AUTH_HEADER_USER: 'X-Forwarded-User',
  INITIAL_OWNER: 'alice@example.com',
  INTERNAL_PROXY_SECRET: 'secret',
  CREDENTIALS_KEY: Buffer.alloc(32, 7).toString('base64'),
  ALLOWED_DB_HOSTS: 'user-db',
  DATA_SOURCE: 'postgres',
};

const originalEnv: NodeJS.ProcessEnv = process.env;

function withEnv(overrides: Record<string, string | undefined>): void {
  const env: Record<string, string | undefined> = { ...BASE_ENV, ...overrides };
  process.env = Object.fromEntries(
    Object.entries(env).filter((entry: [string, string | undefined]) => entry[1] !== undefined),
  );
}

function loadPostgresConfig(): PostgresConfig {
  const config: Config = loadConfig();
  if (config.DATA_SOURCE !== 'postgres') throw new Error(`Loaded ${config.DATA_SOURCE} config`);
  return config;
}

/** The environment of `DATA_SOURCE=local`: none of the postgres values. */
const LOCAL_ENV: Record<string, string | undefined> = {
  DATA_SOURCE: 'local',
  LOCAL_DB_DIR: '/var/lib/malva',
  DB_HOST: undefined,
  DB_PORT: undefined,
  DB_NAME: undefined,
  DB_USER: undefined,
  DB_PASSWORD: undefined,
  ALLOWED_DB_HOSTS: undefined,
};

afterEach(() => {
  process.env = originalEnv;
});

describe('loadConfig DATA_SOURCE', () => {
  it('requires the database values for postgres', () => {
    withEnv({});

    const config: PostgresConfig = loadPostgresConfig();

    expect(config.DB_HOST).toBe('localhost');
    expect(config.DB_PORT).toBe(5432);
  });

  it('defaults DB_PORT to 5432 for postgres', () => {
    withEnv({ DB_PORT: undefined });

    expect(loadPostgresConfig().DB_PORT).toBe(5432);
  });

  it.each(['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'ALLOWED_DB_HOSTS', 'CREDENTIALS_KEY'])(
    'fails startup for postgres without %s',
    (name: string) => {
      withEnv({ [name]: undefined });

      expect(() => loadConfig()).toThrow('Invalid environment variables');
    },
  );

  it('needs no database values for demo and drops them', () => {
    withEnv({
      DATA_SOURCE: 'demo',
      DB_HOST: undefined,
      DB_PORT: undefined,
      DB_NAME: undefined,
      DB_USER: undefined,
      DB_PASSWORD: 'leftover',
      ALLOWED_DB_HOSTS: undefined,
    });

    const config: Config = loadConfig();

    expect(config.DATA_SOURCE).toBe('demo');
    expect(config).not.toHaveProperty('DB_PASSWORD');
    expect(config).not.toHaveProperty('CREDENTIALS_KEY');
    expect(config.PORT).toBe(3000);
  });

  it('needs only LOCAL_DB_DIR for local, no database values but the server key', () => {
    withEnv({ ...LOCAL_ENV, DB_PASSWORD: 'leftover' });

    const config: Config = loadConfig();

    expect(config.DATA_SOURCE).toBe('local');
    expect((config as LocalConfig).LOCAL_DB_DIR).toBe('/var/lib/malva');
    expect((config as LocalConfig).CREDENTIALS_KEY.equals(Buffer.alloc(32, 7))).toBe(true);
    expect(config).not.toHaveProperty('DB_PASSWORD');
  });

  it.each(['missing', 'not base64!', Buffer.alloc(16).toString('base64')])(
    'fails startup for local with the invalid server key %s',
    (value: string) => {
      withEnv({ ...LOCAL_ENV, CREDENTIALS_KEY: value === 'missing' ? undefined : value });

      expect(() => loadConfig()).toThrow('Invalid environment variables');
    },
  );

  it('fails startup for local without LOCAL_DB_DIR', () => {
    withEnv({ ...LOCAL_ENV, LOCAL_DB_DIR: undefined });

    expect(() => loadConfig()).toThrow('Invalid environment variables');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['unknown', 'mariadb'],
  ])('fails startup with a clear message when it is %s', (_label: string, value?: string) => {
    withEnv({ DATA_SOURCE: value });

    expect(() => loadConfig()).toThrow(
      'DATA_SOURCE is required and must be one of: postgres, local, demo',
    );
  });
});

describe('loadConfig INITIAL_OWNER', () => {
  it('is one username, trimmed', () => {
    withEnv({ INITIAL_OWNER: '  alice@example.com ' });

    expect(loadConfig().INITIAL_OWNER).toBe('alice@example.com');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['only spaces', '   '],
  ])('fails startup when it is %s', (_label: string, value: string | undefined) => {
    withEnv({ INITIAL_OWNER: value });

    expect(() => loadConfig()).toThrow('INITIAL_OWNER');
  });

  it('fails startup for a list of usernames with a clear message', () => {
    withEnv({ INITIAL_OWNER: 'alice@example.com,bob@example.com' });

    expect(() => loadConfig()).toThrow(
      'INITIAL_OWNER must be a single username, not a comma-separated list',
    );
  });
});

describe('loadConfig CREDENTIALS_KEY', () => {
  it('decodes the 32-byte credential key', () => {
    withEnv({});

    const config: PostgresConfig = loadPostgresConfig();

    expect(config.CREDENTIALS_KEY.equals(Buffer.alloc(32, 7))).toBe(true);
  });

  it.each([
    ['CREDENTIALS_KEY missing', { CREDENTIALS_KEY: undefined }],
    ['CREDENTIALS_KEY not base64', { CREDENTIALS_KEY: 'not base64!' }],
    ['CREDENTIALS_KEY 16 bytes', { CREDENTIALS_KEY: Buffer.alloc(16).toString('base64') }],
  ])('fails startup when %s', (_label: string, overrides: Record<string, string | undefined>) => {
    withEnv(overrides);

    expect(() => loadConfig()).toThrow('Invalid environment variables');
  });
});

describe('loadConfig ALLOWED_DB_HOSTS', () => {
  it('parses `host` and `host:port` entries, lower-cased and trimmed', () => {
    withEnv({ ALLOWED_DB_HOSTS: ' User-DB , 10.0.0.5:5433,' });

    const config: PostgresConfig = loadPostgresConfig();

    expect(config.ALLOWED_DB_HOSTS).toEqual([
      { host: 'user-db', port: null },
      { host: '10.0.0.5', port: 5433 },
    ]);
    expect(config.ALLOWED_DB_HOSTS.map(formatAllowedDbHost)).toEqual(['user-db', '10.0.0.5:5433']);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['only commas', ' , '],
    ['a port out of range', 'db:70000'],
    ['a port that is not a number', 'db:abc'],
    ['an entry with a space', 'my db'],
  ])('fails startup when it is %s', (_label: string, value: string | undefined) => {
    withEnv({ ALLOWED_DB_HOSTS: value });

    expect(() => loadConfig()).toThrow('Invalid environment variables');
  });
});

describe('isDbHostAllowed', () => {
  const allowed: AllowedDbHost[] = [
    { host: 'hibiscus-db', port: null },
    { host: '10.0.0.5', port: 3307 },
  ];

  it('matches the host exactly and case-insensitively, any port for a host-only entry', () => {
    expect(isDbHostAllowed(allowed, { host: 'HIBISCUS-DB', port: 3306 })).toBe(true);
    expect(isDbHostAllowed(allowed, { host: 'hibiscus-db', port: 1234 })).toBe(true);
  });

  it('matches the port when the entry names one', () => {
    expect(isDbHostAllowed(allowed, { host: '10.0.0.5', port: 3307 })).toBe(true);
    expect(isDbHostAllowed(allowed, { host: '10.0.0.5', port: 3306 })).toBe(false);
  });

  it.each(['hibiscus-db.evil.example', 'evil-hibiscus-db', 'hibiscus', '10.0.0.50', ''])(
    'rejects %j',
    (host: string) => {
      expect(isDbHostAllowed(allowed, { host, port: 3307 })).toBe(false);
    },
  );
});

describe('loadConfig LOG_LEVEL', () => {
  it.each(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])(
    'accepts %s',
    (level: string) => {
      withEnv({ LOG_LEVEL: level });

      expect(loadConfig().LOG_LEVEL).toBe(level);
    },
  );

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['unknown', 'verbose'],
  ])('fails startup when it is %s', (_label: string, value: string | undefined) => {
    withEnv({ LOG_LEVEL: value });

    expect(() => loadConfig()).toThrow('LOG_LEVEL: must be one of: fatal, error, warn, info');
  });
});

describe('loadConfig errors', () => {
  it('names the invalid variables but never prints their values', () => {
    const values: Record<string, string> = {
      PORT: 'canary-port',
      LOG_LEVEL: 'canary-level',
      FINTS_PRODUCT_ID: 'canary-product',
      CREDENTIALS_KEY: 'canary-key!',
      ALLOWED_DB_HOSTS: 'canary host',
      DB_PORT: 'canary-db-port',
    };
    withEnv({ ...values, INTERNAL_PROXY_SECRET: '' });

    let message: string = '';
    try {
      loadConfig();
    } catch (error: unknown) {
      message = String(error);
    }

    for (const name of [...Object.keys(values), 'INTERNAL_PROXY_SECRET']) {
      expect(message).toContain(name);
    }
    expect(message).not.toContain('canary');
  });
});
