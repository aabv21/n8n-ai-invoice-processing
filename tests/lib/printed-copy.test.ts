import { describe, expect, test } from 'vitest';
import { missingFromPrintedCopy, textTokens } from '../../src/lib/printed-copy.ts';

const CUFE = '874aa2167ffe7ba5ba74f3ab44139e03202f3b1266c2d6bd27118a53cbfa3b0e74c093dcf3e866fc613a490a99a6ebaa';
const FIELDS = { invoice_number: 'CEV1187', supplier_tax_id: '900373115-4', total: 1656480, buyer_tax_id: '901555210-1', cufe: CUFE };
// A printed copy as a PDF text layer reads it: labels and values split by spaces, a colon or none.
const PRINTED = `Vidrimar Envases S.A.S. NIT 900.373.115-4 Number: CEV1187 Bill to: Magdaport S.A.S. NIT 901.555.210-1 Glass jar 250 ml 1200 $ 950 $ 1.140.000 Subtotal $ 1.392.000 IVA 19% $ 264.480 Total $ 1.656.480 CUFE: ${CUFE}`;

describe('textTokens', () => {
  test('splits on whitespace and on : ; ( ) [ ] # | and quotes, and trims sentence punctuation', () =>
    expect(textTokens('No.:CEV-1187; total (COP $1.656.480,00). "x"')).toEqual(['No.', 'CEV-1187', 'total', 'COP', '$1.656.480,00', 'x']));
  test('no text, no tokens', () => expect(textTokens(' \n\t ')).toEqual([]));
});

describe('missingFromPrintedCopy', () => {
  test('finds the number, the NIT and the total in a consistent printed copy', () =>
    expect(missingFromPrintedCopy(FIELDS, PRINTED)).toEqual([]));

  test.each([
    ['es-CO with cents', 'Total $ 1.656.480,00'],
    ['en-US with cents', 'Total COP 1,656,480.00'],
    ['a currency sign against it', 'Total $1.656.480.'],
    ['no separators', 'Total 1656480'],
  ])('reads the total printed %s', (_label, total) =>
    expect(missingFromPrintedCopy(FIELDS, PRINTED.replace('Total $ 1.656.480', total))).toEqual([]));

  test('a total with cents must be printed with them', () => {
    const usd = { ...FIELDS, total: 2191.5 };
    expect(missingFromPrintedCopy(usd, PRINTED.replace('Total $ 1.656.480', 'Total US$ 2,191.50'))).toEqual([]);
    expect(missingFromPrintedCopy(usd, PRINTED.replace('Total $ 1.656.480', 'Total US$ 2,191'))).toEqual(['total']);
  });

  // Compared by value, not by digits: a forged XML total 100 times the printed one must not pass
  // because both strip to the same digits.
  test('the total is compared by its value in cents, wherever the decimal mark sits', () => {
    expect(missingFromPrintedCopy({ ...FIELDS, total: 165648000 }, PRINTED.replace('Total $ 1.656.480', 'Total $ 1.656.480,00'))).toEqual(['total']);
    expect(missingFromPrintedCopy({ ...FIELDS, total: 16564.8 }, PRINTED)).toEqual(['total']);
    expect(missingFromPrintedCopy({ ...FIELDS, total: 16564.8 }, PRINTED.replace('Total $ 1.656.480', 'Total $ 16.564,80'))).toEqual([]);
  });

  test('a token whose digit groups are not three long, or that mixes group marks, is not an amount', () => {
    expect(missingFromPrintedCopy({ ...FIELDS, total: 165480 }, PRINTED.replace('Total $ 1.656.480', 'Total $ 1.65.480'))).toEqual(['total']);
    expect(missingFromPrintedCopy(FIELDS, PRINTED.replace('Total $ 1.656.480', 'Total $ 1.656,480'))).toEqual(['total']);
  });

  test('an all-digit number matches only a token that is all digits', () => {
    const numbered = { ...FIELDS, invoice_number: '1001' };
    for (const printed of ['Qty 1.001', 'Total 1,001.00', 'Ref 10-01', 'Ref 1/001', 'Ref 1_001']) {
      expect(missingFromPrintedCopy(numbered, PRINTED.replace('Number: CEV1187', printed)), printed).toEqual(['invoice_number']);
    }
    expect(missingFromPrintedCopy(numbered, PRINTED.replace('Number: CEV1187', 'Number: 1001'))).toEqual([]);
  });

  test('the number may be printed with a hyphen, in any case', () =>
    expect(missingFromPrintedCopy(FIELDS, PRINTED.replace('Number: CEV1187', 'No. cev-1187'))).toEqual([]));

  test('the NIT may be printed without its check digit', () =>
    expect(missingFromPrintedCopy(FIELDS, PRINTED.replace('900.373.115-4', '900373115'))).toEqual([]));

  test('a number that only appears inside a longer token is missing', () => {
    expect(missingFromPrintedCopy({ ...FIELDS, invoice_number: '1187' }, PRINTED)).toEqual(['invoice_number']);
    expect(missingFromPrintedCopy({ ...FIELDS, invoice_number: 'CEV118' }, PRINTED)).toEqual(['invoice_number']);
  });

  test('a total whose digits only sit inside a longer amount, the NIT, or the CUFE is missing', () => {
    expect(missingFromPrintedCopy({ ...FIELDS, total: 656480 }, PRINTED)).toEqual(['total']);
    expect(missingFromPrintedCopy({ ...FIELDS, total: 373115 }, PRINTED)).toEqual(['total']);
    // 2167 sits in the CUFE's digits; 900373115 and 901555210 are the two NITs, printed bare.
    expect(missingFromPrintedCopy({ ...FIELDS, total: 2167 }, PRINTED)).toEqual(['total']);
    const bareNits = PRINTED.replace('900.373.115-4', '900373115').replace('901.555.210-1', '901555210');
    expect(missingFromPrintedCopy({ ...FIELDS, total: 900373115 }, bareNits)).toEqual(['total']);
    expect(missingFromPrintedCopy({ ...FIELDS, total: 901555210 }, bareNits)).toEqual(['total']);
  });

  test('a number equal to a NIT or the CUFE cannot be confirmed by that NIT or CUFE', () =>
    expect(missingFromPrintedCopy({ ...FIELDS, invoice_number: '9015552101' }, PRINTED)).toEqual(['invoice_number']));

  test('another NIT is missing', () =>
    expect(missingFromPrintedCopy({ ...FIELDS, supplier_tax_id: '900373116-4' }, PRINTED)).toEqual(['supplier_tax_id']));

  test('a copy with no text layer misses all three', () =>
    expect(missingFromPrintedCopy(FIELDS, '  \n ')).toEqual(['invoice_number', 'supplier_tax_id', 'total']));

  test('a field the XML lacks cannot be confirmed', () =>
    expect(missingFromPrintedCopy({ ...FIELDS, invoice_number: null, supplier_tax_id: null, total: null }, PRINTED))
      .toEqual(['invoice_number', 'supplier_tax_id', 'total']));
});
