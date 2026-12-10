import type {
  HibiscusKontoRow,
  HibiscusUmsatzRow,
  HibiscusUmsatztypRow,
} from '../hibiscus-mapping';

/** A `konto` row with every optional column empty; `overrides` set the rest. */
export function konto(overrides: Partial<HibiscusKontoRow> & { id: number }): HibiscusKontoRow {
  return {
    kontonummer: `100${overrides.id}`,
    name: 'Erika Mustermann',
    bezeichnung: null,
    waehrung: 'EUR',
    saldo: null,
    saldo_datum: null,
    iban: null,
    bic: null,
    kategorie: null,
    ...overrides,
  };
}

/** An `umsatztyp` row with every optional column empty; `overrides` set the rest. */
export function umsatztyp(
  overrides: Partial<HibiscusUmsatztypRow> & { id: number },
): HibiscusUmsatztypRow {
  return {
    name: `Category ${overrides.id}`,
    nummer: null,
    pattern: null,
    isregex: 0,
    umsatztyp: 2,
    parent_id: null,
    color: null,
    customcolor: 0,
    kommentar: null,
    konto_id: null,
    konto_kategorie: null,
    flags: 0,
    ...overrides,
  };
}

/** An `umsatz` row with every optional column empty; `overrides` set the rest. */
export function umsatz(
  overrides: Partial<HibiscusUmsatzRow> & { id: number; konto_id: number },
): HibiscusUmsatzRow {
  return {
    empfaenger_konto: null,
    empfaenger_blz: null,
    empfaenger_name: null,
    empfaenger_name2: null,
    betrag: -10,
    zweck: null,
    zweck2: null,
    zweck3: null,
    datum: '2026-01-15',
    valuta: '2026-01-16',
    saldo: null,
    art: null,
    gvcode: null,
    endtoendid: null,
    purposecode: null,
    customerref: null,
    mandateid: null,
    creditorid: null,
    kommentar: null,
    umsatztyp_id: null,
    flags: 0,
    ...overrides,
  };
}
