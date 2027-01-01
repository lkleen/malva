/**
 * Checks by hand whether a bank accepts Malva's FinTS product registration: it opens one dialog
 * with the bank through Malva's own `FintsSession` (`src/fints/lib-fints-session.ts`), lists the
 * TAN methods and accounts and, if asked, fetches each account's balance. Read-only — the session
 * uses only the dialog, TAN, balance and statement segments and never sends an order.
 *
 * Run it from the repository root in your own terminal (it asks for your PIN without echoing it,
 * and the PIN never leaves this process except to the bank):
 *
 *   node --env-file=.env.dev.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     packages/backend/scripts/fints-probe.mts
 *
 * It needs `FINTS_PRODUCT_ID` in the environment and Node 22.15 or later (`module.registerHooks`).
 * The ID, the PIN and the TAN are never printed. A photoTAN image is written to a temporary file
 * and deleted once the TAN is entered.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import type {
  LoadFnOutput,
  LoadHookContext,
  ResolveFnOutput,
  ResolveHookContext,
} from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { Interface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { BankAccountKind, TanMethodOption } from '@malva/shared/contracts/bank-connections';
import type {
  FintsBankAccount,
  FintsSession,
  FintsSynchronization,
  PendingChallenge,
  TanPrompt,
} from '../src/fints/fints-session.ts';
import { FINTS_PRODUCT_ID_PATTERN } from '../src/fints/product-id.ts';

type SessionModule = typeof import('../src/fints/lib-fints-session.ts');
type FintsErrorClass = (typeof import('../src/fints/fints-session.ts'))['FintsError'];

/**
 * The backend's sources are CommonJS-style TypeScript (extensionless imports, parameter
 * properties), which Node's type stripping cannot run. These hooks resolve extensionless relative
 * imports to `.ts` and transpile the backend's `src/` files with TypeScript.
 */
const BACKEND_SRC: string = fileURLToPath(new URL('../src/', import.meta.url));

function isBackendSource(fileUrl: string): boolean {
  return fileURLToPath(fileUrl).startsWith(BACKEND_SRC);
}

registerHooks({
  resolve(
    specifier: string,
    context: ResolveHookContext,
    nextResolve: (specifier: string, context?: ResolveHookContext) => ResolveFnOutput,
  ): ResolveFnOutput {
    const relative: boolean = specifier.startsWith('./') || specifier.startsWith('../');
    const parent: string | undefined = context.parentURL;
    const fromBackend: boolean =
      parent !== undefined && parent.startsWith('file:') && isBackendSource(parent);
    if (relative && fromBackend && !/\.[cm]?[jt]s$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(
    url: string,
    context: LoadHookContext,
    nextLoad: (url: string, context?: LoadHookContext) => LoadFnOutput,
  ): LoadFnOutput {
    if (!url.startsWith('file:') || !url.endsWith('.ts') || !isBackendSource(url)) {
      return nextLoad(url, context);
    }
    const path: string = fileURLToPath(url);
    const output: ts.TranspileOutput = ts.transpileModule(readFileSync(path, 'utf8'), {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: 'module', source: output.outputText, shortCircuit: true };
  },
});

const { createLibFintsSessionFactory, fintsProductVersion }: SessionModule =
  await import('../src/fints/lib-fints-session.ts');
const FintsError: FintsErrorClass = (await import('../src/fints/fints-session.ts')).FintsError;

interface RootPackage {
  readonly version: string;
}

/** Malva's major.minor, read from the root package.json. */
function productVersion(): string {
  const path: URL = new URL('../../../package.json', import.meta.url);
  const pkg: RootPackage = JSON.parse(readFileSync(path, 'utf8')) as RootPackage;
  return fintsProductVersion(pkg.version);
}

function productId(): string {
  const value: string | undefined = process.env['FINTS_PRODUCT_ID'];
  if (value === undefined) throw new Error('FINTS_PRODUCT_ID is not set');
  if (!FINTS_PRODUCT_ID_PATTERN.test(value)) {
    throw new Error('FINTS_PRODUCT_ID must be 25 characters, digits and capital letters');
  }
  return value;
}

/** Reads a line without echoing it, for the PIN. */
async function askHidden(prompt: string): Promise<string> {
  const stdin: NodeJS.ReadStream = process.stdin;
  if (!stdin.isTTY) throw new Error('The PIN prompt needs an interactive terminal');
  process.stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise<string>((resolve: (value: string) => void, reject: (e: Error) => void) => {
    let value: string = '';
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === '\u0003') {
          stdin.setRawMode(false);
          reject(new Error('Cancelled'));
          return;
        }
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        value = char === '\u007f' ? value.slice(0, -1) : value + char;
      }
    };
    stdin.on('data', onData);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void) => setTimeout(resolve, ms));
}

/** Asks for TANs on the terminal; a photoTAN image goes to a temporary file. */
function terminalPrompt(rl: Interface): TanPrompt {
  return {
    async request(challenge: PendingChallenge): Promise<string | undefined> {
      console.log(`\nThe bank asks for approval: ${challenge.message ?? '(no text)'}`);
      if (challenge.kind === 'decoupled') {
        // Never ask the bank again before the delay it stated.
        await Promise.all([
          rl.question('Approve it in your banking app, then press Return: '),
          sleep(challenge.pollDelayMs ?? 0),
        ]);
        return undefined;
      }
      if (challenge.image === null) return (await rl.question('TAN: ')).trim();
      const extension: string = challenge.image.mimeType.split('/')[1] ?? 'png';
      const file: string = join(tmpdir(), `malva-phototan-${process.pid}.${extension}`);
      writeFileSync(file, challenge.image.bytes);
      console.log(`photoTAN image: ${file}  (open it and scan it with your app)`);
      try {
        return (await rl.question('TAN: ')).trim();
      } finally {
        rmSync(file);
      }
    },
    settled(): void {
      // Nothing is shown between challenges.
    },
  };
}

function printTanMethods(methods: readonly TanMethodOption[]): void {
  console.log('\nTAN methods offered:');
  methods.forEach((method: TanMethodOption) => {
    const notes: string[] = [
      method.decoupled ? 'app approval' : '',
      method.supported ? '' : 'not supported by Malva',
    ].filter((note: string) => note !== '');
    console.log(
      `  ${method.id}  ${method.name}${notes.length > 0 ? `  (${notes.join(', ')})` : ''}`,
    );
  });
}

async function askTanMedium(rl: Interface, method: TanMethodOption): Promise<string | null> {
  if (method.media.length === 0) return null;
  console.log(`TAN media: ${method.media.join(', ')}`);
  const medium: string = (
    await rl.question(method.media_required ? 'TAN medium: ' : 'TAN medium (Return for none): ')
  ).trim();
  return medium === '' ? null : medium;
}

function printAccounts(accounts: readonly FintsBankAccount[]): void {
  console.log(`\nAccounts (${accounts.length}):`);
  accounts.forEach((account: FintsBankAccount) => {
    const kind: BankAccountKind = account.kind;
    const id: string = account.iban ?? `${account.accountNumber}/${account.subaccount ?? ''}`;
    const sync: string = account.syncable ? 'statements' : 'no statements';
    console.log(`  ${kind}  ${id}  ${account.name ?? ''}  (${sync})`);
  });
}

async function probe(rl: Interface, session: FintsSession): Promise<void> {
  const first: FintsSynchronization = await session.synchronize();
  console.log('\nFirst synchronization (product ID and login): success');
  printTanMethods(first.tanMethods);
  if (first.tanMethods.length === 0) throw new Error('The bank offers no TAN method for this user');
  const picked: string = (await rl.question('TAN method id: ')).trim();
  const method: TanMethodOption | undefined = first.tanMethods.find(
    (candidate: TanMethodOption) => candidate.id === picked,
  );
  if (method === undefined) throw new Error(`TAN method ${picked} is not in the list`);
  session.selectTanMethod(method.id, await askTanMedium(rl, method));

  const second: FintsSynchronization = await session.synchronize();
  console.log('\nSecond synchronization (accounts): success');
  printAccounts(second.accounts);

  const wantBalances: string = (await rl.question('\nFetch balances too? (y/N) ')).trim();
  if (wantBalances.toLowerCase() !== 'y') return;
  for (const account of second.accounts) {
    const label: string = account.iban ?? account.accountNumber;
    const balance: Awaited<ReturnType<FintsSession['getBalance']>> =
      await session.getBalance(account);
    console.log(
      balance === null
        ? `  ${label}: the bank offers no balance`
        : `  ${label}: ${balance.amount} ${account.currency} (${balance.date})`,
    );
  }
}

async function main(): Promise<void> {
  const id: string = productId();
  console.log('Malva FinTS probe — read-only. Find your bank’s FinTS PIN/TAN URL on its website.');
  // A readline interface echoes every key it sees, even while paused, so it is closed before the
  // PIN prompt and a new one is opened after it.
  const login: Interface = createInterface({ input: process.stdin, output: process.stdout });
  const url: string = (await login.question('FinTS URL (https://…): ')).trim();
  const blz: string = (await login.question('BLZ: ')).trim();
  const userId: string = (
    await login.question('User ID (Anmeldename / Legitimations-ID): ')
  ).trim();
  login.close();
  const pin: string = await askHidden('PIN (not shown): ');
  const rl: Interface = createInterface({ input: process.stdin, output: process.stdout });

  const session: FintsSession = createLibFintsSessionFactory({
    productId: id,
    productVersion: productVersion(),
  })({
    login: {
      bankCode: blz,
      serverUrl: url,
      loginName: userId,
      customerId: null,
      pin,
      tanMethod: null,
      tanMedium: null,
      bankingInformation: null,
    },
    prompt: terminalPrompt(rl),
    onBankAnswers: (): void => undefined,
  });
  try {
    await probe(rl, session);
  } finally {
    rl.close();
  }
}

main().catch((error: unknown) => {
  if (error instanceof FintsError) {
    // The message carries the bank's return codes (e.g. for the product ID), never the PIN.
    console.error(`\nFAILED (${error.code}): ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
