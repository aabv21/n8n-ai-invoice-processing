import { describe, expect, test } from 'vitest';
import { childrenNamed, descend, parseXml, textAt, XmlError } from '../../src/lib/xml-reader.ts';

describe('parseXml', () => {
  test('reads nested elements by local name, with their attributes and text', () => {
    const root = parseXml('<?xml version="1.0" encoding="UTF-8"?>\n<inv:Invoice xmlns:inv="urn:x" xmlns:cbc="urn:y"><cbc:ID schemeID="2" schemeName=\'31\'>SETP-1</cbc:ID><Empty/></inv:Invoice>');
    expect(root.name).toBe('Invoice');
    expect(root.children.map((c) => c.name)).toEqual(['ID', 'Empty']);
    const id = root.children[0]!;
    expect(id.text).toBe('SETP-1');
    expect([...id.attributes]).toEqual([['schemeID', '2'], ['schemeName', '31']]);
    expect(root.children[1]).toMatchObject({ name: 'Empty', text: '', children: [] });
  });

  test('leaves namespace declarations out of the attributes', () =>
    expect([...parseXml('<a xmlns="urn:a" xmlns:b="urn:b" b:c="1"/>').attributes]).toEqual([['c', '1']]));

  test('accepts > inside a quoted attribute value', () =>
    expect(parseXml('<a note="x > y" other=\'"q"\'/>').attributes.get('note')).toBe('x > y'));

  test('decodes the predefined and numeric entities in text and attributes', () => {
    const root = parseXml('<a t="&lt;&amp;&quot;">&lt;b&gt; &amp; &apos;c&apos; &#209;&#xF1;</a>');
    expect(root.text).toBe("<b> & 'c' Ññ");
    expect(root.attributes.get('t')).toBe('<&"');
  });

  test('keeps CDATA verbatim, markup and ampersands included', () =>
    expect(parseXml('<d><![CDATA[<?xml version="1.0"?><Invoice a="1">&amp;</Invoice>]]></d>').text)
      .toBe('<?xml version="1.0"?><Invoice a="1">&amp;</Invoice>'));

  test('joins text split by a comment or CDATA, and leaves child text out', () =>
    expect(parseXml('<a>x<!-- note -->y<![CDATA[z]]><b>child</b>w</a>').text).toBe('xyzw'));

  test('skips a byte order mark, the declaration, comments and processing instructions around the root', () =>
    expect(parseXml('\uFEFF<?xml version="1.0"?>\n<!-- before --><?pi x?>\n<a>1</a>\n<!-- after -->\n').text).toBe('1'));

  test.each([
    ['a DOCTYPE, so no entity is ever defined or expanded', '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', /DOCTYPE/],
    ['an undefined entity', '<a>&nbsp;</a>', /entity/],
    ['a numeric reference outside Unicode', '<a>&#x110000;</a>', /character reference/],
    ['a mismatched closing tag', '<a><b></a></b>', /closing tag/],
    ['an unclosed element', '<a><b></b>', /unclosed/],
    ['text after the root', '<a/>trailing', /after the root/],
    ['a second root', '<a/><b/>', /after the root/],
    ['an empty document', '   ', /no root/],
    ['an unterminated comment', '<a><!-- open</a>', /unterminated/],
    ['an unterminated CDATA section', '<a><![CDATA[open</a>', /unterminated/],
    ['an attribute without a quoted value', '<a b=1/>', /attribute/],
    ['a repeated attribute', '<a b="1" b="2"/>', /attribute/],
    ['a stray <', '<a>1 < 2</a>', /name/],
  ])('rejects %s', (_label, xml, message) => {
    expect(() => parseXml(xml)).toThrow(XmlError);
    expect(() => parseXml(xml)).toThrow(message);
  });

  test('rejects a document longer than maxChars before reading it', () =>
    expect(() => parseXml(`<a>${'x'.repeat(100)}</a>`, { maxChars: 50 })).toThrow(/longer than 50/));

  test('rejects nesting deeper than maxDepth', () => {
    const deep = (n: number) => `${'<a>'.repeat(n)}${'</a>'.repeat(n)}`;
    expect(() => parseXml(deep(10), { maxDepth: 10 })).not.toThrow();
    expect(() => parseXml(deep(11), { maxDepth: 10 })).toThrow(/deeper than 10/);
  });

  test('rejects more elements than maxElements, counting self-closing ones', () => {
    expect(() => parseXml(`<r>${'<e/>'.repeat(9)}</r>`, { maxElements: 10 })).not.toThrow();
    expect(() => parseXml(`<r>${'<e/>'.repeat(10)}</r>`, { maxElements: 10 })).toThrow(/more than 10 elements/);
  });

  // A hostile XML can't take hundreds of MB of heap: past 2,500,000 characters or 100,000
  // elements (about 33 MB of element objects, measured) it is refused, and the ZIP falls back.
  test('by default, refuses a document over 2,500,000 characters or 100,000 elements', () => {
    expect(() => parseXml(`<r>${'x'.repeat(2_500_000)}</r>`)).toThrow(/longer than 2500000/);
    expect(() => parseXml(`<r>${'<e/>'.repeat(100_000)}</r>`)).toThrow(/more than 100000 elements/);
  });

  test('reads a large flat document in linear time', () => {
    const xml = `<r>${'<i a="1">v</i>'.repeat(99_999)}</r>`;
    const started = performance.now();
    expect(parseXml(xml).children).toHaveLength(99_999);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('descend, textAt and childrenNamed', () => {
  const root = parseXml('<Invoice><Party><Tax><ID> 900 </ID></Tax></Party><Line n="1"/><Other/><Line n="2"/><Blank>  </Blank></Invoice>');

  test('descend follows the first child of each name', () => expect(descend(root, 'Party', 'Tax', 'ID')?.name).toBe('ID'));
  test('descend is undefined when a step is missing', () => expect(descend(root, 'Party', 'Nope', 'ID')).toBeUndefined());
  test('textAt trims the text, and is null for a missing or blank element', () => {
    expect(textAt(root, 'Party', 'Tax', 'ID')).toBe('900');
    expect(textAt(root, 'Blank')).toBeNull();
    expect(textAt(root, 'Missing')).toBeNull();
  });
  test('childrenNamed keeps document order', () =>
    expect(childrenNamed(root, 'Line').map((l) => l.attributes.get('n'))).toEqual(['1', '2']));
});
