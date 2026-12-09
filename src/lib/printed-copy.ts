// Checks a DIAN e-invoice's XML against the printed copy (the PDF) in the same ZIP: its number, its
// supplier NIT, and its total must each appear in the PDF's text layer as a whole token. It is a
// consistency check between two copies the supplier sent, not authentication: nothing verifies the
// XML's signature, so a forged XML beside a genuine PDF is what this catches, and a forged pair that
// agrees passes. A token is a run of text between whitespace or : ; ( ) [ ] # | and quotes, so the
// number never matches inside a longer token, and the total matches only a token that is wholly an
// amount, compared by its value in cents: `$ 1.656.480`, `1,656,480.00` and `1.656.480,00` all read
// as 1656480.00 (format.ts prints COP with no decimals, USD with two), and `1.656.480,00` never
// reads as 165648000. A token equal to the supplier's or the buyer's NIT, or to the CUFE, never
// confirms the number or the total. No label positions are parsed: layouts vary too much. So any
// printed amount equal to the XML's total confirms it (the subtotal, the tax or a line, which lowers
// a forged total rather than raising it), and an all-digit number is confirmed by any all-digit
// token with those digits, such as a quantity, though never by `1.001`, `10-01` or `1/001`. Pure: no
// I/O, no clock.

export type PrintedField = 'invoice_number' | 'supplier_tax_id' | 'total';

export interface PrintedFields {
  invoice_number: string | null;
  /** The NIT with its check digit, `900373115-4`, or another ID's number alone. */
  supplier_tax_id: string | null;
  total: number | null;
  buyer_tax_id: string | null;
  cufe: string | null;
}

const DELIMITERS = new Set([':', ';', '(', ')', '[', ']', '#', '|', '"', "'"]);

function isDigit(char: string): boolean {
  return char >= '0' && char <= '9';
}

function isSpace(char: string): boolean {
  return char.trim() === '';
}

function hasAlphanumeric(token: string): boolean {
  return /[0-9A-Za-z]/.test(token);
}

/** Sentence punctuation after a number (`1.656.480.`, `1.656.480,`) isn't part of it. */
function trimTrailingPunctuation(token: string): string {
  let end = token.length;
  while (end > 1 && (token.charAt(end - 1) === '.' || token.charAt(end - 1) === ',') && isDigit(token.charAt(end - 2))) end--;
  return token.slice(0, end);
}

/** The text's tokens, in order: runs between whitespace and the delimiters above, each with a letter or digit. */
export function textTokens(text: string): string[] {
  const tokens: string[] = [];
  let current = '';
  const flush = (): void => {
    const token = trimTrailingPunctuation(current);
    if (hasAlphanumeric(token)) tokens.push(token);
    current = '';
  };
  for (const char of text) {
    if (isSpace(char) || DELIMITERS.has(char)) flush();
    else current += char;
  }
  flush();
  return tokens;
}

/** A token's identifier form: uppercase, with `-`, `.`, `/` and `_` dropped. */
function identifier(token: string): string {
  return token.toUpperCase().replace(/[-./_]/g, '');
}

/** The part of a token after its currency prefix (`$`, `US$`, `COP`), or null when it isn't digits and marks. */
function amountBody(token: string): string | null {
  let start = 0;
  while (start < token.length && !isDigit(token.charAt(start))) start++;
  const body = token.slice(start);
  if (body === '' || !/^[A-Za-z$]*$/.test(token.slice(0, start)) || !/^\d[\d.,]*$/.test(body) || !isDigit(body.charAt(body.length - 1))) return null;
  return body;
}

/**
 * A token's value in integer cents when it is wholly an amount, else null. A final `.` or `,`
 * followed by exactly two digits is the decimal mark; every other mark must be one character used
 * throughout, splitting groups of exactly three digits after a first group of one to three.
 */
function amountCents(token: string): number | null {
  const body = amountBody(token);
  if (body === null) return null;
  const last = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','));
  const hasDecimals = last !== -1 && body.length - last - 1 === 2;
  const integer = hasDecimals ? body.slice(0, last) : body;
  const marks = [...new Set(integer.replace(/\d/g, ''))];
  if (marks.length > 1 || (hasDecimals && marks[0] === body.charAt(last))) return null;
  if (marks.length === 1) {
    const [first = '', ...rest] = integer.split(marks[0] ?? '');
    if (first.length < 1 || first.length > 3 || rest.some((group) => group.length !== 3)) return null;
  }
  const cents = Number(integer.replace(/[.,]/g, '')) * 100 + (hasDecimals ? Number(body.slice(last + 1)) : 0);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** A NIT's number and its number with the check digit: `900373115` and `9003731154`. */
function nitForms(taxId: string | null): string[] {
  if (taxId === null) return [];
  const [body = '', checkDigit = ''] = taxId.split('-');
  if (body === '') return [];
  return checkDigit === '' ? [body] : [body, `${body}${checkDigit}`];
}

/** The fields of `fields` the printed copy's `text` doesn't show; [] when it shows all three. */
export function missingFromPrintedCopy(fields: PrintedFields, text: string): PrintedField[] {
  const supplierNit = nitForms(fields.supplier_tax_id);
  const excluded = new Set([...supplierNit, ...nitForms(fields.buyer_tax_id), ...(fields.cufe === null ? [] : [identifier(fields.cufe)])]);
  const tokens = textTokens(text);
  const identifiers = tokens.map(identifier);
  const amounts = new Set(
    tokens.filter((token) => !excluded.has(identifier(amountBody(token) ?? '').replace(/,/g, ''))).map(amountCents).filter((cents) => cents !== null),
  );
  const missing: PrintedField[] = [];

  const number = fields.invoice_number === null ? '' : identifier(fields.invoice_number);
  // An all-digit number matches only an all-digit token, never `1.001`, `1,001.00`, `10-01` or `1/001`.
  const allDigits = /^\d+$/.test(number);
  const found = tokens.some((token) => identifier(token) === number && !excluded.has(number) && (!allDigits || /^\d+$/.test(token)));
  if (number === '' || !found) missing.push('invoice_number');
  if (supplierNit.length === 0 || !identifiers.some((token) => supplierNit.includes(token))) missing.push('supplier_tax_id');
  if (fields.total === null || !amounts.has(Math.round(Math.abs(fields.total) * 100))) missing.push('total');
  return missing;
}
