import { describe, expect, it } from 'vitest';
import { extractDocx, extractPdf } from '../../src/services/knowledge/extractors';
import { decodeText, kindOf, normalizeText } from '../../src/services/knowledge/parsers';
import { makeDocx, makePdf } from '../support/knowledge-files';

describe('kindOf', () => {
  it('maps extensions, ignoring case', () => {
    expect(kindOf('a.txt')).toBe('txt');
    expect(kindOf('NOTES.MD')).toBe('md');
    expect(kindOf('x.markdown')).toBe('md');
    expect(kindOf('x.PDF')).toBe('pdf');
    expect(kindOf('report.final.docx')).toBe('docx');
  });
  it('refuses other types and names without an extension', () => {
    expect(kindOf('a.exe')).toBeNull();
    expect(kindOf('a.doc')).toBeNull();
    expect(kindOf('README')).toBeNull();
    expect(kindOf('.txt.exe')).toBeNull();
  });
});

describe('normalizeText', () => {
  it('uses \\n, drops control characters, collapses blank runs and trims', () => {
    expect(normalizeText('  a\r\nb \r\n\r\n\r\n\r\nc\u0000\u0007  ')).toBe('a\nb\n\nc');
  });
});

describe('decodeText', () => {
  it('reads UTF-8 and drops a byte-order mark', () => {
    expect(decodeText(Buffer.from('\ufeffHéllo\r\nwörld', 'utf8'))).toBe('Héllo\nwörld');
  });
  it('reads UTF-16 with a byte-order mark', () => {
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hi there', 'utf16le')]);
    expect(decodeText(le)).toBe('Hi there');
  });
  it('refuses binary content', () => {
    expect(() => decodeText(Buffer.from([0x68, 0x00, 0x69, 0x00, 0x01]))).toThrow();
  });
  it('gives an empty string for an empty file', () => {
    expect(decodeText(new Uint8Array())).toBe('');
  });
});

describe('extractPdf', () => {
  it('reads the text of every page in order', async () => {
    const text = await extractPdf(makePdf([['First page quokka', 'second line'], ['Page two heron']]));
    expect(text).toContain('First page quokka');
    expect(text.indexOf('quokka')).toBeLessThan(text.indexOf('heron'));
  });
  it('gives an empty string for a PDF without a text layer', async () => {
    expect(await extractPdf(makePdf([[], []]))).toBe('');
  });
  it('fails with knowledge_unreadable for a damaged PDF', async () => {
    await expect(extractPdf(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Broken'))).rejects.toMatchObject({
      error: { code: 'knowledge_unreadable' },
    });
    await expect(extractPdf(Buffer.from('not a pdf at all'))).rejects.toMatchObject({
      error: { code: 'knowledge_unreadable' },
    });
  });
});

describe('extractDocx', () => {
  it('reads the paragraphs', async () => {
    const text = await extractDocx(await makeDocx(['One para', 'Two para & more']));
    expect(text).toBe('One para\n\nTwo para & more');
  });
  it('fails with knowledge_unreadable for a file that is not a Word document', async () => {
    await expect(extractDocx(Buffer.from('plain text pretending to be docx'))).rejects.toMatchObject({
      error: { code: 'knowledge_unreadable' },
    });
  });
});
