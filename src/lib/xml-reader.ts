// A small XML reader for the DIAN e-invoice: elements, attributes, text, CDATA, and the five
// predefined entities plus character references, read in one linear pass with no regular
// expression over the document. It never reads a DTD: a DOCTYPE is refused, so no entity can be
// defined, expanded, or fetched. Elements and attributes are keyed by local name (the prefix before
// ':' is dropped), since a UBL document may bind any prefix to its namespaces. Pure: no I/O.

export interface XmlElement {
  /** The local name: `cbc:ID` is `ID`. */
  readonly name: string;
  /** Attributes by local name, entities decoded; namespace declarations (`xmlns`, `xmlns:*`) left out. */
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  /** The element's own text and CDATA, in document order, entities decoded; its children's text is left out. */
  readonly text: string;
}

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlError';
  }
}

export interface XmlLimits {
  /** The longest document read at all, in UTF-16 code units. */
  maxChars: number;
  /** The deepest element nesting accepted. */
  maxDepth: number;
  /** The most elements accepted: each costs about 330 bytes of heap (measured), so 100,000 is about 33 MB. */
  maxElements: number;
}

// A DIAN AttachedDocument, its embedded invoice included, runs to a few hundred kilobytes; DIAN caps
// the whole email at 2 MB. These bounds leave room while keeping a planted document cheap to refuse.
const DEFAULT_LIMITS: XmlLimits = { maxChars: 2_500_000, maxDepth: 64, maxElements: 100_000 };

const PREDEFINED_ENTITIES = new Map([
  ['lt', '<'],
  ['gt', '>'],
  ['amp', '&'],
  ['quot', '"'],
  ['apos', "'"],
]);

interface OpenElement {
  qname: string;
  name: string;
  attributes: Map<string, string>;
  children: XmlElement[];
  textParts: string[];
}

function localName(qname: string): string {
  const colon = qname.indexOf(':');
  return colon === -1 ? qname : qname.slice(colon + 1);
}

function isNamespaceDeclaration(qname: string): boolean {
  return qname === 'xmlns' || qname.startsWith('xmlns:');
}

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function isNameChar(code: number, first: boolean): boolean {
  if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f || code === 0x3a || code >= 0xc0) return true;
  return !first && ((code >= 0x30 && code <= 0x39) || code === 0x2d || code === 0x2e || code === 0xb7);
}

function isXmlChar(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

function skipSpace(s: string, from: number): number {
  let pos = from;
  while (pos < s.length && isSpace(s.charCodeAt(pos))) pos++;
  return pos;
}

function readName(s: string, start: number): [string, number] {
  let end = start;
  while (end < s.length && isNameChar(s.charCodeAt(end), end === start)) end++;
  if (end === start) throw new XmlError(`expected a name at offset ${String(start)}`);
  return [s.slice(start, end), end];
}

function skipPast(s: string, from: number, terminator: string, what: string): number {
  const end = s.indexOf(terminator, from);
  if (end === -1) throw new XmlError(`unterminated ${what}`);
  return end + terminator.length;
}

function digitsOnly(text: string, hex: boolean): boolean {
  if (text === '') return false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const decimal = code >= 0x30 && code <= 0x39;
    const hexLetter = (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);
    if (!decimal && !(hex && hexLetter)) return false;
  }
  return true;
}

function characterReference(body: string): string {
  const hex = body.startsWith('#x');
  const digits = body.slice(hex ? 2 : 1);
  const code = digitsOnly(digits, hex) && digits.length <= 8 ? Number.parseInt(digits, hex ? 16 : 10) : Number.NaN;
  if (!isXmlChar(code)) throw new XmlError(`invalid character reference &${body};`);
  return String.fromCodePoint(code);
}

/** `raw` with every entity and character reference replaced; any other `&name;` is refused. */
function decodeEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  let out = '';
  let pos = 0;
  for (;;) {
    const amp = raw.indexOf('&', pos);
    if (amp === -1) return out + raw.slice(pos);
    const semi = raw.indexOf(';', amp + 1);
    if (semi === -1) throw new XmlError('unterminated entity');
    const body = raw.slice(amp + 1, semi);
    const predefined = PREDEFINED_ENTITIES.get(body);
    let decoded: string;
    if (predefined !== undefined) decoded = predefined;
    else if (body.startsWith('#')) decoded = characterReference(body);
    else throw new XmlError(`undefined entity &${body.slice(0, 20)};`);
    out += raw.slice(pos, amp) + decoded;
    pos = semi + 1;
  }
}

function close(open: OpenElement): XmlElement {
  return { name: open.name, attributes: open.attributes, children: open.children, text: open.textParts.join('') };
}

/** Reads a start tag's attributes from `from`; returns them and the offset of its `>` or `/>`. */
function readAttributes(s: string, from: number, qname: string): [Map<string, string>, number] {
  const attributes = new Map<string, string>();
  const seen = new Set<string>();
  let pos = from;
  for (;;) {
    const next = skipSpace(s, pos);
    if (next >= s.length) throw new XmlError(`unterminated tag <${qname}`);
    if (s.charAt(next) === '>' || s.startsWith('/>', next)) return [attributes, next];
    if (next === pos) throw new XmlError(`malformed attribute in <${qname}>`);
    const [attrName, afterName] = readName(s, next);
    let cursor = skipSpace(s, afterName);
    if (s.charAt(cursor) !== '=') throw new XmlError(`attribute ${attrName} in <${qname}> has no value`);
    cursor = skipSpace(s, cursor + 1);
    const quote = s.charAt(cursor);
    if (quote !== '"' && quote !== "'") throw new XmlError(`attribute ${attrName} in <${qname}> needs a quoted value`);
    const end = s.indexOf(quote, cursor + 1);
    if (end === -1) throw new XmlError(`unterminated attribute value in <${qname}>`);
    const value = s.slice(cursor + 1, end);
    if (value.includes('<')) throw new XmlError(`attribute ${attrName} in <${qname}> contains <`);
    if (seen.has(attrName)) throw new XmlError(`repeated attribute ${attrName} in <${qname}>`);
    seen.add(attrName);
    const key = localName(attrName);
    if (!isNamespaceDeclaration(attrName) && !attributes.has(key)) attributes.set(key, decodeEntities(value));
    pos = end + 1;
  }
}

/** Parses `source` into its root element, or throws an `XmlError` naming the first problem. */
export function parseXml(source: string, limits: Partial<XmlLimits> = {}): XmlElement {
  const { maxChars, maxDepth, maxElements } = { ...DEFAULT_LIMITS, ...limits };
  if (source.length > maxChars) throw new XmlError(`XML document longer than ${String(maxChars)} characters`);
  const s = source.startsWith('\uFEFF') ? source.slice(1) : source;
  const stack: OpenElement[] = [];
  let root: XmlElement | undefined;
  let pos = 0;
  let elements = 0;

  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    const textEnd = lt === -1 ? s.length : lt;
    if (textEnd > pos) {
      const raw = s.slice(pos, textEnd);
      const top = stack.at(-1);
      if (top) top.textParts.push(decodeEntities(raw));
      else if (raw.trim() !== '') throw new XmlError(root ? 'text after the root element' : 'text before the root element');
    }
    if (lt === -1) break;
    pos = lt;

    if (s.startsWith('<!--', pos)) {
      pos = skipPast(s, pos + 4, '-->', 'comment');
    } else if (s.startsWith('<![CDATA[', pos)) {
      const end = s.indexOf(']]>', pos + 9);
      if (end === -1) throw new XmlError('unterminated CDATA section');
      const top = stack.at(-1);
      if (!top) throw new XmlError('CDATA outside the root element');
      top.textParts.push(s.slice(pos + 9, end));
      pos = end + 3;
    } else if (s.startsWith('<!', pos)) {
      throw new XmlError(s.startsWith('<!DOCTYPE', pos) ? 'a DOCTYPE is not accepted' : 'unexpected <! declaration');
    } else if (s.startsWith('<?', pos)) {
      pos = skipPast(s, pos + 2, '?>', 'processing instruction');
    } else if (s.startsWith('</', pos)) {
      const [qname, afterName] = readName(s, pos + 2);
      const end = skipSpace(s, afterName);
      if (s.charAt(end) !== '>') throw new XmlError(`malformed closing tag </${qname}`);
      const top = stack.pop();
      if (top?.qname !== qname) throw new XmlError(`closing tag </${qname}> does not match <${top?.qname ?? 'nothing'}>`);
      const element = close(top);
      const parent = stack.at(-1);
      if (parent) parent.children.push(element);
      else root = element;
      pos = end + 1;
    } else {
      if (root !== undefined && stack.length === 0) throw new XmlError('a second element after the root element');
      if (stack.length >= maxDepth) throw new XmlError(`elements nested deeper than ${String(maxDepth)}`);
      elements++;
      if (elements > maxElements) throw new XmlError(`more than ${String(maxElements)} elements`);
      const [qname, afterName] = readName(s, pos + 1);
      const [attributes, end] = readAttributes(s, afterName, qname);
      const open: OpenElement = { qname, name: localName(qname), attributes, children: [], textParts: [] };
      if (s.charAt(end) === '/') {
        const element = close(open);
        const parent = stack.at(-1);
        if (parent) parent.children.push(element);
        else root = element;
        pos = end + 2;
      } else {
        stack.push(open);
        pos = end + 1;
      }
    }
  }

  const unclosed = stack.at(-1);
  if (unclosed) throw new XmlError(`unclosed element <${unclosed.qname}>`);
  if (!root) throw new XmlError('no root element');
  return root;
}

/** Every child of `element` with the local name `name`, in document order. */
export function childrenNamed(element: XmlElement, name: string): XmlElement[] {
  return element.children.filter((child) => child.name === name);
}

/** Follows the first child of each name in turn; undefined as soon as one is missing. */
export function descend(element: XmlElement, ...names: string[]): XmlElement | undefined {
  let current: XmlElement | undefined = element;
  for (const name of names) {
    current = current.children.find((child) => child.name === name);
    if (!current) return undefined;
  }
  return current;
}

/** The trimmed text at the end of `names`, or null when that element is missing or blank. */
export function textAt(element: XmlElement, ...names: string[]): string | null {
  const text = descend(element, ...names)?.text.trim() ?? '';
  return text === '' ? null : text;
}
