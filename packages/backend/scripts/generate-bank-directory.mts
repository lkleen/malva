/**
 * Generates `src/banks/bundesbank-banks.json` from the Bundesbank's BLZ file ("Bankleitzahlendateien",
 * the fixed-width text variant), which you download yourself from bundesbank.de. This script never
 * downloads anything.
 *
 *   node scripts/generate-bank-directory.mts <path to the BLZ text file>
 *
 * Every line has 168 characters, ISO-8859-1. Fields (1-based positions):
 *
 *   1-8     Bankleitzahl (BLZ)
 *   9       Merkmal: 1 = head office (Hauptstelle), 2 = branch
 *   10-67   Bezeichnung (name)
 *   68-72   PLZ
 *   73-107  Ort (city)
 *   108-134 Kurzbezeichnung
 *   135-139 PAN
 *   140-150 BIC
 *   151-152 Prüfzifferberechnungsmethode
 *   153-158 Datensatznummer
 *   159     Änderungskennzeichen
 *   160     Bankleitzahlenlöschung
 *   161-168 Nachfolge-Bankleitzahl
 *
 * Only head offices are kept (one entry per BLZ), sorted by BLZ. Run it again after each Bundesbank
 * release (March, June, September, December).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface BankRecord {
  bank_code: string;
  name: string;
  city: string | null;
  bic: string | null;
}

const MIN_LINE_LENGTH = 150;
const OUTPUT: URL = new URL('../src/banks/bundesbank-banks.json', import.meta.url);

function field(line: string, from: number, to: number): string {
  return line.slice(from - 1, to).trim();
}

function orNull(value: string): string | null {
  return value === '' ? null : value;
}

function parseBlzFile(content: string): BankRecord[] {
  const banks: Map<string, BankRecord> = new Map<string, BankRecord>();
  for (const line of content.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    if (line.length < MIN_LINE_LENGTH) {
      throw new Error(
        `A BLZ line has ${line.length} characters, expected at least ${MIN_LINE_LENGTH}`,
      );
    }
    if (line.charAt(8) !== '1') continue;
    const bankCode: string = field(line, 1, 8);
    if (!/^[0-9]{8}$/.test(bankCode)) throw new Error(`Not a BLZ: ${bankCode}`);
    banks.set(bankCode, {
      bank_code: bankCode,
      name: field(line, 10, 67),
      city: orNull(field(line, 73, 107)),
      bic: orNull(field(line, 140, 150)),
    });
  }
  return [...banks.values()].sort((a: BankRecord, b: BankRecord): number =>
    a.bank_code.localeCompare(b.bank_code),
  );
}

const path: string | undefined = process.argv[2];
if (path === undefined) {
  throw new Error('Usage: node scripts/generate-bank-directory.mts <BLZ text file>');
}
const banks: BankRecord[] = parseBlzFile(readFileSync(path, 'latin1'));
if (banks.length === 0) throw new Error('The file has no head offices; is it the BLZ text file?');
writeFileSync(fileURLToPath(OUTPUT), `${JSON.stringify(banks, null, 2)}\n`);
console.log(`Wrote ${banks.length} banks to ${fileURLToPath(OUTPUT)}`);
