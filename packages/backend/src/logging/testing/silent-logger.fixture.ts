import { beforeEach } from 'vitest';
import { createLogger, installLogger } from '../logger';

// A Vitest setup file. At load time for `beforeAll` hooks, and before every test so that a logger
// one test installed never reaches the next.
installLogger(createLogger('silent'));
beforeEach((): void => installLogger(createLogger('silent')));
