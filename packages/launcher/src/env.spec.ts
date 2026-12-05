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
      PORT: '4000',
      AUTH_HEADER_USER: 'X-Forwarded-User',
      ALLOWED_USERS: 'local@localhost',
      INTERNAL_PROXY_SECRET: 's',
    });
  });

  it('adds LOCAL_DB_DIR in local mode', () => {
    const env: Record<string, string> = buildBackendEnv(
      {
        mode: 'local',
        dataDir: '/my/data',
        backendPort: 4000,
        proxySecret: 's',
      },
      {},
    );
    expect(env).toMatchObject({
      DATA_SOURCE: 'local',
      LOCAL_DB_DIR: '/my/data',
      PORT: '4000',
      AUTH_HEADER_USER: 'X-Forwarded-User',
      ALLOWED_USERS: 'local@localhost',
      INTERNAL_PROXY_SECRET: 's',
    });
  });
});
