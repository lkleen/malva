import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeEmbeddedProductId } from './product-id';

/**
 * Embeds Malva's FinTS product ID into a built backend. Run only by official release builds:
 *
 *   node dist/fints/embed-product-id.js <file holding the ID> <backend dist directory>
 *
 * The ID comes from a file (a BuildKit secret mount or a CI temp file), never from an argument
 * or a build arg, so it shows up in no process list, image history or log.
 */
function main(): void {
  const [secretFile, distDir] = process.argv.slice(2);
  if (secretFile === undefined || distDir === undefined) {
    throw new Error('Usage: embed-product-id.js <file holding the ID> <backend dist directory>');
  }
  const productId: string = readFileSync(secretFile, 'utf8').trim();
  writeEmbeddedProductId(productId, join(distDir, 'fints'));
  // eslint-disable-next-line no-console -- build script output, not an app log
  console.log('[embed-product-id] FinTS product ID embedded');
}

main();
