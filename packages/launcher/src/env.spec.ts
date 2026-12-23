import { describe, expect, it } from 'vitest';
import { buildBackendEnv } from './env';

const base: NodeJS.ProcessEnv = { PATH: '/bin', HOME: '/h', DB_PASSWORD: 'leak', SECRET: 'x' };

describe('buildBackendEnv', () => {
  it('builds the demo env without DB vars or unrelated vars', () => {
    const env: Record<string, string> = buildBackendEnv(
      {
        mode: 'demo',
        dataDir: '/data',
        backendPort: 4000,
        proxySecret: 's',
      },
      base,
    );
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/h',
      DATA_SOURCE: 'demo',
      LOG_LEVEL: 'info',
      PORT: '4000',
      AUTH_HEADER_USER: 'X-Forwarded-User',
      ALLOWED_USERS: 'local@localhost',
      INTERNAL_PROXY_SECRET: 's',
    });
  });

  it('adds LOCAL_DB_DIR and CREDENTIALS_KEY in local mode', () => {
    const env: Record<string, string> = buildBackendEnv(
      {
        mode: 'local',
        dataDir: '/my/data',
        backendPort: 4000,
        proxySecret: 's',
        credentialsKey: 'k',
      },
      {},
    );
    expect(env).toMatchObject({
      DATA_SOURCE: 'local',
      LOG_LEVEL: 'info',
      LOCAL_DB_DIR: '/my/data',
      CREDENTIALS_KEY: 'k',
      PORT: '4000',
      AUTH_HEADER_USER: 'X-Forwarded-User',
      ALLOWED_USERS: 'local@localhost',
      INTERNAL_PROXY_SECRET: 's',
    });
  });

  it('throws in local mode without a credentials key', () => {
    expect(() =>
      buildBackendEnv({ mode: 'local', dataDir: '/d', backendPort: 1, proxySecret: 's' }, {}),
    ).toThrow('credentialsKey');
  });
});
