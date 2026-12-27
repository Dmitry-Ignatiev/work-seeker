import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { plainTextLayout } from '@/server/tailor/fallback-layout';
import { fitToPages, MIN_SCALE } from '@/server/tailor/fit-pages';
import { buildLayoutPdf } from '@/server/tailor/layout-pdf';

const cv = (lines: number) => plainTextLayout(Array.from({ length: lines }, (_, i) => `Line ${i + 1} of the CV`).join('\n'));
const pages = async (layout: ReturnType<typeof cv>) =>
  (await PDFDocument.load((await buildLayoutPdf({ layout, edits: [] })).buffer)).getPageCount();

/** The most lines that fit on one page at full size. */
async function fullPage() {
  let lines = 30;
  while ((await pages(cv(lines + 1))) === 1) lines++;
  return lines;
}

const size = (layout: ReturnType<typeof cv>) => layout.paragraphs[0]!.runs[0]!.size;
/** Turns every line after the first into a bullet. */
function bulleted(layout: ReturnType<typeof cv>) {
  for (const p of layout.paragraphs.slice(1)) p.bullet = { char: '•', at: 0, font: 'Arial', size: 10 };
  return layout;
}

describe('fitting a CV into one page', () => {
  it('leaves a CV that fits alone', async () => {
    const layout = cv(10);
    expect(await fitToPages({ layout, edits: [] }, 1)).toBe(layout);
  });

  it('removes blank space before touching the text size', async () => {
    const layout = cv((await fullPage()) - 2);
    for (const p of layout.paragraphs.slice(0, 8)) p.spaceBefore = 12;
    expect(await pages(layout)).toBe(2);
    const fitted = await fitToPages({ layout, edits: [] }, 1);
    expect(size(fitted)).toBe(size(layout));
    expect(await pages(fitted)).toBe(1);
  });

  it('drops the page breaks of a two-page original', async () => {
    const layout = cv(20);
    for (const p of layout.paragraphs.slice(10)) p.page = 1;
    expect(await pages(layout)).toBe(2);
    expect(await pages(await fitToPages({ layout, edits: [] }, 1))).toBe(1);
  });

  it('leaves out bullets from the end, but never a rewritten one', async () => {
    const count = (await fullPage()) * 3;
    const layout = bulleted(cv(count));
    const before = `Line ${count} of the CV`;
    const fitted = await fitToPages({ layout, edits: [{ before, after: `${before}, rewritten` }] }, 1);
    const texts = fitted.paragraphs.map(p => p.runs.map(r => r.text).join(''));
    expect(texts.length).toBeLessThan(count);
    expect(texts).toContain('Line 2 of the CV');
    expect(texts).toContain(before);
    expect(size(fitted)).toBeCloseTo(size(layout) * MIN_SCALE);
    expect(await pages(fitted)).toBe(1);
  });

  it('shrinks further when there are no bullets to leave out', async () => {
    const layout = cv(Math.round((await fullPage()) * 1.8));
    const fitted = await fitToPages({ layout, edits: [] }, 1);
    expect(fitted.paragraphs).toHaveLength(layout.paragraphs.length);
    expect(await pages(fitted)).toBe(1);
  });
});

describe('fitting a Hebrew CV into one page', () => {
  it('measures and fits it, while the Hebrew text stays as written', async () => {
    const line = 'פיתוח מערכות אבטחה וניטור רשתות בסביבת ענן';
    const layout = plainTextLayout(Array.from({ length: 80 }, () => line).join('\n'));
    const fitted = await fitToPages({ layout, edits: [] }, 1);
    expect((await PDFDocument.load((await buildLayoutPdf({ layout: fitted, edits: [], measureOnly: true })).buffer)).getPageCount()).toBe(1);
    expect(size(fitted)).toBeLessThan(size(layout));
    expect(fitted.paragraphs[0]!.runs[0]!.text).toBe(line);
  });
});
