import type { LevelWithSilent } from 'pino';
import { z } from 'zod';
import { FINTS_PRODUCT_ID_PATTERN } from '../fints/product-id';

/** One `ALLOWED_DB_HOSTS` entry. `port: null` allows every port of the host. */
export interface AllowedDbHost {
  /** Lower-cased; matched case-insensitively. */
  readonly host: string;
  readonly port: number | null;
}

/** The host and port a database connection goes to. */
export interface DbHostTarget {
  readonly host: string;
  readonly port: number;
}

const AllowedDbHostSchema = z
  .string()
  .regex(/^[^:\s]+(:\d{1,5})?$/, 'ALLOWED_DB_HOSTS entries must be `host` or `host:port`')
  .transform((entry: string): AllowedDbHost => {
    const [host, port] = entry.split(':');
    if (host === undefined) throw new Error(`Unparsable ALLOWED_DB_HOSTS entry: ${entry}`);
    return { host: host.toLowerCase(), port: port === undefined ? null : Number(port) };
  })
  .refine(
    (entry: AllowedDbHost): boolean =>
      entry.port === null || (entry.port >= 1 && entry.port <= 65535),
    'ALLOWED_DB_HOSTS ports must be between 1 and 65535',
  );

/**
 * The server key (AES-256-GCM): base64 of exactly 32 bytes (`openssl rand -base64 32`). Shared by
 * `postgres` (encrypts the users' database passwords) and `local` (encrypts the bank PINs; the
 * launcher creates it). Losing it means re-entering every stored password and PIN.
 */
const CredentialsKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'CREDENTIALS_KEY must be base64')
  .transform((value: string): Buffer => Buffer.from(value, 'base64'))
  .refine(
    (key: Buffer): boolean => key.length === 32,
    'CREDENTIALS_KEY must decode to exactly 32 bytes',
  );

const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const satisfies readonly LevelWithSilent[];

/**
 * The values every data source needs.
 *
 * Note: `INTERNAL_PROXY_SECRET` is validated here, but the *header name* it arrives on
 * (`X-Internal-Auth-Secret`) is intentionally not configurable — see
 * `src/middleware/auth.ts`'s `INTERNAL_AUTH_SECRET_HEADER` constant. Only the identity header's
 * name (`AUTH_HEADER_USER`) is configurable, per docs/architecture.md#authentication.
 */
const CommonConfigSchema = z.object({
  /**
   * The lowest level that is logged. Deployment-scoped: an operator raises it to `debug` on one
   * deployment to look into a problem there.
   */
  LOG_LEVEL: z.enum(LOG_LEVELS, {
    // The default message quotes the value.
    errorMap: (): { message: string } => ({ message: `must be one of: ${LOG_LEVELS.join(', ')}` }),
  }),
  PORT: z.coerce.number().int().positive(),
  AUTH_HEADER_USER: z.string().min(1, 'AUTH_HEADER_USER is required'),
  ALLOWED_USERS: z
    .string()
    .min(1, 'ALLOWED_USERS is required')
    .transform((value: string): string[] =>
      value
        .split(',')
        .map((entry: string): string => entry.trim())
        .filter((entry: string): boolean => entry.length > 0),
    )
    .refine(
      (users: string[]): boolean => users.length > 0,
      'ALLOWED_USERS must contain at least one username after parsing',
    ),
  INTERNAL_PROXY_SECRET: z.string().min(1, 'INTERNAL_PROXY_SECRET is required'),
  /**
   * The only optional value, on purpose: Malva's own FinTS product ID is embedded by official
   * builds, never committed. Set it only when you build Malva yourself, with the ID of your own
   * registration (see README.md, "FinTS product ID"). Neither set nor embedded means no FinTS
   * sync. Deployment-scoped: each self-built deployment brings its own registration.
   */
  FINTS_PRODUCT_ID: z
    .string()
    .regex(
      FINTS_PRODUCT_ID_PATTERN,
      'FINTS_PRODUCT_ID must be a 25-character FinTS product registration number',
    )
    .optional(),
});

/**
 * `DATA_SOURCE=postgres`: the app database and each user's own PostgreSQL database. Users
 * configure their database in setup; the app database holds only `app_users`.
 */
const PostgresConfigSchema = CommonConfigSchema.extend({
  DATA_SOURCE: z.literal('postgres'),
  /** `DB_*`: the app database. It holds only `app_users`; each user's data is elsewhere. */
  DB_HOST: z.string().min(1, 'DB_HOST is required'),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().min(1, 'DB_NAME is required'),
  DB_USER: z.string().min(1, 'DB_USER is required'),
  DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required'),
  /**
   * The database hosts users may point their database at: comma-separated `host` or `host:port`.
   * Checked when the settings are saved and again before every pool is created.
   */
  ALLOWED_DB_HOSTS: z
    .string()
    .min(1, 'ALLOWED_DB_HOSTS is required')
    .transform((value: string): string[] =>
      value
        .split(',')
        .map((entry: string): string => entry.trim())
        .filter((entry: string): boolean => entry.length > 0),
    )
    .pipe(z.array(AllowedDbHostSchema).min(1, 'ALLOWED_DB_HOSTS must contain at least one host')),
  CREDENTIALS_KEY: CredentialsKeySchema,
});

/**
 * `DATA_SOURCE=local`: one embedded PGlite database in a local folder. Exactly one user is
 * allowed. The server key encrypts the bank PINs.
 */
const LocalConfigSchema = CommonConfigSchema.extend({
  DATA_SOURCE: z.literal('local'),
  LOCAL_DB_DIR: z.string().min(1, 'LOCAL_DB_DIR is required'),
  /** Encrypts the bank PINs. The launcher creates it in its data folder. */
  CREDENTIALS_KEY: CredentialsKeySchema,
});

/** `DATA_SOURCE=demo`: the bundled demo data in memory; no database is configured or reached. */
const DemoConfigSchema = CommonConfigSchema.extend({
  DATA_SOURCE: z.literal('demo'),
});

const DATA_SOURCES: readonly string[] = [
  PostgresConfigSchema.shape.DATA_SOURCE.value,
  LocalConfigSchema.shape.DATA_SOURCE.value,
  DemoConfigSchema.shape.DATA_SOURCE.value,
];

/**
 * All runtime configuration and secrets for this app. Built once, in this module, from
 * `process.env` — no other module reads `process.env` directly. Every field here except
 * `FINTS_PRODUCT_ID` is required: a missing or invalid value is a startup failure (thrown below),
 * never a silent default.
 *
 * `DATA_SOURCE` picks the shape. It is deployment-scoped: the same build serves all three, and
 * each launch picks one.
 */
const ConfigSchema = z.discriminatedUnion(
  'DATA_SOURCE',
  [PostgresConfigSchema, LocalConfigSchema, DemoConfigSchema],
  {
    errorMap: (issue: z.ZodIssueOptionalMessage, context: z.ErrorMapCtx): { message: string } =>
      issue.code === z.ZodIssueCode.invalid_union_discriminator
        ? { message: `DATA_SOURCE is required and must be one of: ${DATA_SOURCES.join(', ')}` }
        : { message: context.defaultError },
  },
);

export type Config = z.infer<typeof ConfigSchema>;

/** Where the users' data comes from: Postgres, local PGlite, or demo data. */
export type DataSource = Config['DATA_SOURCE'];

/** The configuration of `DATA_SOURCE=postgres`, with the `DB_*` values and `ALLOWED_DB_HOSTS`. */
export type PostgresConfig = Extract<Config, { DATA_SOURCE: 'postgres' }>;

/** The configuration of `DATA_SOURCE=local`, with the `LOCAL_DB_DIR`. */
export type LocalConfig = Extract<Config, { DATA_SOURCE: 'local' }>;

/** `Config` for `DATA_SOURCE=demo`: no database settings. */
export type DemoConfig = Extract<Config, { DATA_SOURCE: 'demo' }>;

/** Exact match on the host (case-insensitive), and on the port when the entry names one. */
export function isDbHostAllowed(allowed: readonly AllowedDbHost[], target: DbHostTarget): boolean {
  const host: string = target.host.toLowerCase();
  return allowed.some(
    (entry: AllowedDbHost): boolean =>
      entry.host === host && (entry.port === null || entry.port === target.port),
  );
}

/** An entry as the operator wrote it (lower-cased): `host` or `host:port`. */
export function formatAllowedDbHost(entry: AllowedDbHost): string {
  return entry.port === null ? entry.host : `${entry.host}:${entry.port}`;
}

/**
 * Parses and validates `process.env` into a typed `Config`. Throws on the first missing or
 * invalid value — callers must not catch this to fall back to a default; a bad environment
 * should fail startup.
 */
export function loadConfig(): Config {
  const result = ConfigSchema.safeParse(process.env);
  if (!result.success) {
    // Names and reasons only: this is printed at startup, and the values include secrets.
    const problems: string[] = result.error.issues.map(
      (issue: z.ZodIssue): string => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
  }
  const config = result.data;

  // Additional validation for local mode
  if (config.DATA_SOURCE === 'local' && config.ALLOWED_USERS.length !== 1) {
    throw new Error('DATA_SOURCE=local requires exactly one ALLOWED_USERS');
  }

  return config;
}
