/**
 * Hand-written CAMT files for the parser specs. Every name, IBAN, BIC and reference is made up.
 */

const XML_DECLARATION: string = '<?xml version="1.0" encoding="UTF-8"?>';

function namespace(message: string): string {
  return `urn:iso:std:iso:20022:tech:xsd:${message}`;
}

/**
 * camt.052.001.02 account report: one booked SEPA direct debit (v02 `Sts` text, `BIC`, creditor
 * id, several `Ustrd`) and one pending incoming transfer without `BookgDt`.
 */
export const CAMT_052_V02: string = `${XML_DECLARATION}
<Document xmlns="${namespace('camt.052.001.02')}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <BkToCstmrAcctRpt>
    <GrpHdr>
      <MsgId>MSG-052-02</MsgId>
      <CreDtTm>2026-03-05T08:00:00</CreDtTm>
    </GrpHdr>
    <Rpt>
      <Id>RPT-1</Id>
      <CreDtTm>2026-03-05T08:00:00</CreDtTm>
      <Acct>
        <Id><IBAN>DE00 1234 5678 9012 3456 78</IBAN></Id>
        <Ccy>EUR</Ccy>
        <Ownr><Nm>Erika Mustermann</Nm></Ownr>
        <Svcr><FinInstnId><BIC>TESTDEFFXXX</BIC></FinInstnId></Svcr>
      </Acct>
      <Bal>
        <Tp><CdOrPrtry><Cd>PRCD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">1000.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt><Dt>2026-03-03</Dt></Dt>
      </Bal>
      <Ntry>
        <NtryRef>1</NtryRef>
        <Amt Ccy="EUR">49.99</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-03-04</Dt></BookgDt>
        <ValDt><Dt>2026-03-04</Dt></ValDt>
        <AcctSvcrRef>BANKREF-0001</AcctSvcrRef>
        <BkTxCd><Prtry><Cd>NDDT+105+9248+997</Cd><Issr>DK</Issr></Prtry></BkTxCd>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>E2E-0001</EndToEndId>
              <MndtId>MANDATE-42</MndtId>
            </Refs>
            <RltdPties>
              <Dbtr><Nm>Erika Mustermann</Nm></Dbtr>
              <DbtrAcct><Id><IBAN>DE00123456789012345678</IBAN></Id></DbtrAcct>
              <Cdtr>
                <Nm>Musterstrom GmbH</Nm>
                <Id><PrvtId><Othr><Id>DE98ZZZ09999999999</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id>
              </Cdtr>
              <CdtrAcct><Id><IBAN>DE11520513735120710131</IBAN></Id></CdtrAcct>
            </RltdPties>
            <RltdAgts><CdtrAgt><FinInstnId><BIC>MUSTDEFFXXX</BIC></FinInstnId></CdtrAgt></RltdAgts>
            <Purp><Cd>ELEC</Cd></Purp>
            <RmtInf>
              <Ustrd>Abschlag Maerz 2026 </Ustrd>
              <Ustrd>Kundennr 4711</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
        <AddtlNtryInf>Lastschrift</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">250.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>PDNG</Sts>
        <ValDt><Dt>2026-03-06</Dt></ValDt>
        <NtryDtls>
          <TxDtls>
            <Refs><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
            <RltdPties>
              <Dbtr><Nm>Max Beispiel</Nm></Dbtr>
              <DbtrAcct><Id><IBAN>DE22100100100123456789</IBAN></Id></DbtrAcct>
            </RltdPties>
            <RmtInf><Ustrd>Miete</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Rpt>
  </BkToCstmrAcctRpt>
</Document>`;

/**
 * camt.052.001.08 account report: v08 `Sts/Cd`, `Pty/Nm`, `BICFI`, `DtTm` dates; one booked debit
 * (counterparty with `Othr` account), one pending debit, one booked credit; no balance.
 */
export const CAMT_052_V08: string = `${XML_DECLARATION}
<Document xmlns="${namespace('camt.052.001.08')}">
  <BkToCstmrAcctRpt>
    <GrpHdr>
      <MsgId>MSG-052-08</MsgId>
      <CreDtTm>2026-04-02T09:30:00+02:00</CreDtTm>
    </GrpHdr>
    <Rpt>
      <Id>RPT-8</Id>
      <CreDtTm>2026-04-02T09:30:00+02:00</CreDtTm>
      <Acct>
        <Id><IBAN>de44500105175407324931</IBAN></Id>
        <Svcr><FinInstnId><BICFI>TESTDEFFXXX</BICFI></FinInstnId></Svcr>
      </Acct>
      <Ntry>
        <Amt Ccy="EUR">12.50</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><DtTm>2026-04-01T10:15:00+02:00</DtTm></BookgDt>
        <ValDt><DtTm>2026-04-01T10:15:00+02:00</DtTm></ValDt>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <AcctSvcrRef>TX-REF-0008</AcctSvcrRef>
              <EndToEndId>E2E-0008</EndToEndId>
              <MndtId>NOTPROVIDED</MndtId>
            </Refs>
            <RltdPties>
              <Cdtr><Pty><Nm>Beispiel Baeckerei</Nm></Pty></Cdtr>
              <CdtrAcct><Id><Othr><Id>0001234567</Id></Othr></Id></CdtrAcct>
            </RltdPties>
            <RltdAgts><CdtrAgt><FinInstnId><BICFI>BEISDEFFXXX</BICFI></FinInstnId></CdtrAgt></RltdAgts>
            <RmtInf><Ustrd>Kartenzahlung</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
        <AddtlNtryInf>Kartenzahlung</AddtlNtryInf>
        <AddtlNtryInf>girocard</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">5.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts><Cd>PDNG</Cd></Sts>
        <BookgDt><Dt>2026-04-02</Dt></BookgDt>
        <ValDt><Dt>2026-04-02</Dt></ValDt>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">100.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-03-31</Dt></BookgDt>
        <ValDt><Dt>2026-03-31</Dt></ValDt>
        <NtryDtls>
          <TxDtls>
            <RltdPties>
              <Dbtr><Pty><Nm>Max Beispiel</Nm></Pty></Dbtr>
              <DbtrAcct><Id><IBAN>DE22100100100123456789</IBAN></Id></DbtrAcct>
            </RltdPties>
            <RltdAgts><DbtrAgt><FinInstnId><BICFI>BEISDEFFXXX</BICFI></FinInstnId></DbtrAgt></RltdAgts>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Rpt>
  </BkToCstmrAcctRpt>
</Document>`;

/**
 * camt.053.001.02 with two `Stmt` for two accounts: the first with opening / closing balance, a
 * debit and a credit (running balance), the second with a period but no entries.
 */
export const CAMT_053_V02: string = `${XML_DECLARATION}
<Document xmlns="${namespace('camt.053.001.02')}">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>MSG-053-02</MsgId>
      <CreDtTm>2026-02-01T06:00:00</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>STMT-1</Id>
      <CreDtTm>2026-02-01T06:00:00</CreDtTm>
      <FrToDt>
        <FrDtTm>2026-01-01T00:00:00</FrDtTm>
        <ToDtTm>2026-01-31T23:59:59</ToDtTm>
      </FrToDt>
      <Acct>
        <Id><IBAN>DE00123456789012345678</IBAN></Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Bal>
        <Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">10.10</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Dt><Dt>2025-12-31</Dt></Dt>
      </Bal>
      <Bal>
        <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">2079.80</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt><Dt>2026-01-31</Dt></Dt>
      </Bal>
      <Ntry>
        <Amt Ccy="EUR">2500.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-01-15</Dt></BookgDt>
        <ValDt><Dt>2026-01-15</Dt></ValDt>
        <AcctSvcrRef>NOTPROVIDED</AcctSvcrRef>
        <NtryDtls>
          <TxDtls>
            <Refs><AcctSvcrRef>TX-REF-0101</AcctSvcrRef></Refs>
            <RltdPties>
              <Dbtr><Nm>Beispiel AG</Nm></Dbtr>
              <DbtrAcct><Id><IBAN>DE33500105170000000001</IBAN></Id></DbtrAcct>
              <Cdtr><Nm>Erika Mustermann</Nm></Cdtr>
            </RltdPties>
            <RmtInf><Ustrd>Gehalt Januar</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
        <AddtlNtryInf>Gutschrift</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">410.10</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-01-20</Dt></BookgDt>
        <ValDt><Dt>2026-01-21</Dt></ValDt>
        <AcctSvcrRef>BANKREF-0102</AcctSvcrRef>
      </Ntry>
    </Stmt>
    <Stmt>
      <Id>STMT-2</Id>
      <CreDtTm>2026-02-01T06:00:00</CreDtTm>
      <FrToDt>
        <FrDtTm>2026-01-01T00:00:00</FrDtTm>
        <ToDtTm>2026-01-31T23:59:59</ToDtTm>
      </FrToDt>
      <Acct>
        <Id><IBAN>DE55100100100000000002</IBAN></Id>
        <Ccy>USD</Ccy>
      </Acct>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

/**
 * camt.053.001.08 with namespace prefixes, the currency only on `Amt`, no `FrToDt` (period from
 * the booking dates) and an opening balance.
 */
export const CAMT_053_V08: string = `${XML_DECLARATION}
<doc:Document xmlns:doc="${namespace('camt.053.001.08')}">
  <doc:BkToCstmrStmt>
    <doc:GrpHdr>
      <doc:MsgId>MSG-053-08</doc:MsgId>
      <doc:CreDtTm>2026-05-01T06:00:00</doc:CreDtTm>
    </doc:GrpHdr>
    <doc:Stmt>
      <doc:Id>STMT-8</doc:Id>
      <doc:CreDtTm>2026-05-01T06:00:00</doc:CreDtTm>
      <doc:Acct>
        <doc:Id><doc:IBAN>DE00123456789012345678</doc:IBAN></doc:Id>
        <doc:Ownr><doc:Nm>Erika &amp; Max Mustermann</doc:Nm></doc:Ownr>
      </doc:Acct>
      <doc:Bal>
        <doc:Tp><doc:CdOrPrtry><doc:Cd>OPBD</doc:Cd></doc:CdOrPrtry></doc:Tp>
        <doc:Amt Ccy="EUR">0.30</doc:Amt>
        <doc:CdtDbtInd>CRDT</doc:CdtDbtInd>
        <doc:Dt><doc:DtTm>2026-04-27T00:00:00</doc:DtTm></doc:Dt>
      </doc:Bal>
      <doc:Ntry>
        <doc:Amt Ccy="EUR">0.10</doc:Amt>
        <doc:CdtDbtInd>DBIT</doc:CdtDbtInd>
        <doc:Sts><doc:Cd>BOOK</doc:Cd></doc:Sts>
        <doc:BookgDt><doc:Dt>2026-04-30</doc:Dt></doc:BookgDt>
        <doc:ValDt><doc:Dt>2026-04-30</doc:Dt></doc:ValDt>
      </doc:Ntry>
      <doc:Ntry>
        <doc:Amt Ccy="EUR">0.20</doc:Amt>
        <doc:CdtDbtInd>DBIT</doc:CdtDbtInd>
        <doc:Sts><doc:Cd>BOOK</doc:Cd></doc:Sts>
        <doc:BookgDt><doc:Dt>2026-04-28</doc:Dt></doc:BookgDt>
        <doc:ValDt><doc:Dt>2026-04-28</doc:Dt></doc:ValDt>
        <doc:NtryDtls>
          <doc:TxDtls>
            <doc:RltdPties>
              <doc:Cdtr>
                <doc:Pty>
                  <doc:Nm>Musterverein e.V.</doc:Nm>
                  <doc:Id><doc:PrvtId><doc:Othr><doc:Id>DE77ZZZ00000000001</doc:Id><doc:SchmeNm><doc:Prtry>SEPA</doc:Prtry></doc:SchmeNm></doc:Othr></doc:PrvtId></doc:Id>
                </doc:Pty>
              </doc:Cdtr>
            </doc:RltdPties>
          </doc:TxDtls>
        </doc:NtryDtls>
      </doc:Ntry>
    </doc:Stmt>
  </doc:BkToCstmrStmt>
</doc:Document>`;

/** A camt.054 debit/credit notification: a CAMT message, but not one Malva reads. */
export const CAMT_054: string = `${XML_DECLARATION}
<Document xmlns="${namespace('camt.054.001.08')}">
  <BkToCstmrDbtCdtNtfctn>
    <GrpHdr><MsgId>MSG-054</MsgId><CreDtTm>2026-01-01T00:00:00</CreDtTm></GrpHdr>
  </BkToCstmrDbtCdtNtfctn>
</Document>`;

/** A camt.053 version outside 02–08. */
export const CAMT_053_V13: string = CAMT_053_V02.replace('camt.053.001.02', 'camt.053.001.13');

/** The first `ValDt` of `CAMT_053_V02` removed. */
export const CAMT_053_WITHOUT_VALUE_DATE: string = CAMT_053_V02.replace(
  '<ValDt><Dt>2026-01-15</Dt></ValDt>',
  '',
);

/** An MT940 text export, not XML at all. */
export const MT940_TEXT: string = `:20:STARTUMS
:25:12345678/0001234567
:28C:00001/001
:60F:C260101EUR1000,00
:62F:C260131EUR1000,00
-`;
