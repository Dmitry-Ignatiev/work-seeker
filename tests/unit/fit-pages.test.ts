import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { plainTextLayout } from '@/server/tailor/fallback-layout';
import { fitTightening, MIN_SCALE, tightenLayout } from '@/server/tailor/fit-pages';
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

describe('keeping a CV to its page count', () => {
  it('leaves a CV that fits alone', async () => {
    expect(await fitTightening({ layout: cv(10), edits: [] }, 1)).toEqual({ gaps: 1, scale: 1 });
  });

  it('removes blank space before touching the text size', async () => {
    const layout = cv((await fullPage()) - 2);
    for (const p of layout.paragraphs.slice(0, 8)) p.spaceBefore = 12;
    expect(await pages(layout)).toBe(2);
    const fit = await fitTightening({ layout, edits: [] }, 1);
    expect(fit.scale).toBe(1);
    expect(await pages(tightenLayout(layout, fit))).toBe(1);
  });

  it('then shrinks the text a little', async () => {
    const layout = cv((await fullPage()) + 3);
    const fit = await fitTightening({ layout, edits: [] }, 1);
    expect(fit.scale).toBeLessThan(1);
    expect(await pages(tightenLayout(layout, fit))).toBe(1);
  });

  it('stops at a readable size when the CV is far too long', async () => {
    expect((await fitTightening({ layout: cv((await fullPage()) * 2), edits: [] }, 1)).scale).toBe(MIN_SCALE);
  });
});
