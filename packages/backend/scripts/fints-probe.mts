/**
 * Checks by hand whether a bank accepts Malva's FinTS product registration: it opens one dialog
 * with the bank, lists the TAN methods and accounts and, if asked, fetches each account's balance.
 * Read-only — it uses only the dialog, TAN and balance segments and never sends an order.
 *
 * Run it from the repository root in your own terminal (it asks for your PIN without echoing it,
 * and the PIN never leaves this process except to the bank):
 *
 *   node --env-file=.env.dev.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     packages/backend/scripts/fints-probe.mts
 *
 * It needs `FINTS_PRODUCT_ID` in the environment. The ID, the PIN and the TAN are never printed.
 * A photoTAN image is written to a temporary file and deleted once the TAN is entered.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { Interface } from 'node:readline/promises';
import { FinTSClient, FinTSConfig } from 'lib-fints';
import type {
  AccountBalanceResponse,
  BankAccount,
  BankAnswer,
  ClientResponse,
  SynchronizeResponse,
  UPD,
} from 'lib-fints';

type TanMethod = FinTSConfig['availableTanMethods'][number];
import { FINTS_PRODUCT_ID_PATTERN } from '../src/fints/product-id.ts';

interface RootPackage {
  readonly version: string;
}

/** FinTS allows at most 5 characters: Malva's major.minor, read from the root package.json. */
function productVersion(): string {
  const path: URL = new URL('../../../package.json', import.meta.url);
  const pkg: RootPackage = JSON.parse(readFileSync(path, 'utf8')) as RootPackage;
  const version: string = pkg.version.split('.').slice(0, 2).join('.');
  if (version.length > 5) throw new Error(`Product version "${version}" is longer than 5`);
  return version;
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

function printAnswers(label: string, response: ClientResponse): void {
  console.log(`\n${label}: ${response.success ? 'success' : 'FAILED'}`);
  response.bankAnswers.forEach((answer: BankAnswer) => {
    console.log(`  ${answer.code}  ${answer.text}`);
  });
}

/** Answers a TAN challenge until the bank lets the request through. */
async function answerTan<T extends ClientResponse>(
  rl: Interface,
  first: T,
  continueWith: (reference: string, tan?: string) => Promise<T>,
): Promise<T> {
  let response: T = first;
  while (response.success && response.requiresTan) {
    const reference: string | undefined = response.tanReference;
    if (reference === undefined) throw new Error('The bank asked for a TAN without a reference');
    console.log(`\nThe bank asks for approval: ${response.tanChallenge ?? '(no text)'}`);
    let tan: string | undefined;
    if (response.tanPhoto !== undefined) {
      const extension: string = response.tanPhoto.mimeType.split('/')[1] ?? 'png';
      const file: string = join(tmpdir(), `malva-phototan-${process.pid}.${extension}`);
      writeFileSync(file, response.tanPhoto.image);
      console.log(`photoTAN image: ${file}  (open it and scan it with your app)`);
      tan = (await rl.question('TAN: ')).trim();
      rmSync(file);
    } else if (response.tanChallengeHhdUc !== undefined) {
      console.log('This is a chipTAN flicker code; the probe cannot draw it. Use another method.');
      throw new Error('chipTAN optisch is not supported by the probe');
    } else {
      const input: string = (
        await rl.question('Enter the TAN, or press Return once you approved it in your app: ')
      ).trim();
      tan = input === '' ? undefined : input;
    }
    response = await continueWith(reference, tan);
  }
  return response;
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

  const config: FinTSConfig = FinTSConfig.forFirstTimeUse(
    id,
    productVersion(),
    url,
    blz,
    userId,
    pin,
  );
  const client: FinTSClient = new FinTSClient(config);

  let sync: SynchronizeResponse = await client.synchronize();
  printAnswers('First synchronization (product ID and login)', sync);
  if (!sync.success) {
    console.log(
      '\nThe bank refused the dialog. The codes above say why (e.g. product ID or login).',
    );
    rl.close();
    return;
  }

  const methods: TanMethod[] = config.availableTanMethods;
  console.log('\nTAN methods offered:');
  methods.forEach((method: TanMethod) => console.log(`  ${method.id}  ${method.name}`));
  if (methods.length === 0) throw new Error('The bank offers no TAN method for this user');
  const picked: number = Number((await rl.question('TAN method id: ')).trim());
  client.selectTanMethod(picked);

  sync = await answerTan(rl, await client.synchronize(), (ref: string, tan?: string) =>
    client.synchronizeWithTan(ref, tan),
  );
  printAnswers('Second synchronization (accounts)', sync);
  if (!sync.success) {
    rl.close();
    return;
  }

  const upd: UPD | undefined = config.bankingInformation.upd;
  if (upd === undefined) throw new Error('The bank sent no account list (UPD)');
  const accounts: BankAccount[] = upd.bankAccounts;
  console.log(`\nAccounts (${accounts.length}):`);
  accounts.forEach((account: BankAccount) => {
    console.log(
      `  ${account.accountType}  ${account.iban ?? account.accountNumber}  ${account.product ?? ''}`,
    );
  });

  const wantBalances: string = (await rl.question('\nFetch balances too? (y/N) ')).trim();
  if (wantBalances.toLowerCase() === 'y') {
    for (const account of accounts) {
      const balance: AccountBalanceResponse = await answerTan(
        rl,
        await client.getAccountBalance(account),
        (ref: string, tan?: string) => client.getAccountBalanceWithTan(ref, tan),
      );
      printAnswers(`Balance ${account.iban ?? account.accountNumber}`, balance);
      if (balance.balance !== undefined) {
        console.log(`  ${balance.balance.balance} ${balance.balance.currency}`);
      }
    }
  }
  rl.close();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
