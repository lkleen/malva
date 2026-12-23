import type { LauncherMode } from './args';

export interface BackendEnvParams {
  mode: LauncherMode;
  dataDir: string;
  backendPort: number;
  proxySecret: string;
  /** Required for `local`: encrypts the bank PINs. Not passed for `demo`. */
  credentialsKey?: string;
}

export const LOCAL_USER = 'local@localhost';
export const USER_HEADER = 'X-Forwarded-User';
export const SECRET_HEADER = 'X-Internal-Auth-Secret';

// Only what a Node child needs to run (esp. on Windows); nothing app-related is forwarded.
const PASSTHROUGH_VARS: readonly string[] = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'SystemRoot',
  'SYSTEMROOT',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LANG',
];

export function buildBackendEnv(
  params: BackendEnvParams,
  baseEnv: NodeJS.ProcessEnv,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PASSTHROUGH_VARS) {
    const value: string | undefined = baseEnv[name];
    if (value !== undefined) env[name] = value;
  }
  env['DATA_SOURCE'] = params.mode;
  env['LOG_LEVEL'] = 'info';
  env['PORT'] = String(params.backendPort);
  env['AUTH_HEADER_USER'] = USER_HEADER;
  env['ALLOWED_USERS'] = LOCAL_USER;
  env['INTERNAL_PROXY_SECRET'] = params.proxySecret;
  if (params.mode === 'local') {
    if (params.credentialsKey === undefined)
      throw new Error('credentialsKey is required for local');
    env['LOCAL_DB_DIR'] = params.dataDir;
    env['CREDENTIALS_KEY'] = params.credentialsKey;
  }
  return env;
}
