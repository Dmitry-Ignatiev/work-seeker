import 'server-only';
import { PDFDocument } from 'pdf-lib';
import type { CvLayout, LayoutParagraph, LayoutRun } from '@/server/cv/layout';
import type { LayoutDocxInput } from './layout-docx';
import { buildLayoutPdf, PdfNotSupportedError } from './layout-pdf';

/**
 * Fits a tailored CV into a number of pages (the app asks for one). Gentlest first: blank space, then margins,
 * then slightly smaller text. If it still spills over, bullets are left out from the end of the CV (the oldest
 * roles), keeping the first bullet of each block and every bullet that tailoring rewrote. Only then does the
 * text get smaller still. Pages are counted on the PDF build, whose standard fonts are usually no narrower than
 * the CV's own, and the same fitted layout is used for the DOCX.
 */

export interface Tightening {
  /** Share of the gaps above paragraphs that is kept. */
  gaps: number;
  /** Text size and line height. */
  scale: number;
  /** Cap the page margins. */
  narrow?: boolean;
}

/** Text shrinks this far before any bullet is left out. */
export const MIN_SCALE = 0.8;
/** The last resort, when there are no more bullets to leave out. */
const FLOOR_SCALE = 0.55;
const MAX_MARGIN = { vertical: 30, horizontal: 40 };

const STEPS: Tightening[] = [
  { gaps: 1, scale: 1 },
  { gaps: 0.6, scale: 1 },
  { gaps: 0.3, scale: 1 },
  { gaps: 0.3, scale: 1, narrow: true },
  ...[0.95, 0.9, 0.85, MIN_SCALE].map(scale => ({ gaps: 0.3, scale, narrow: true })),
];
const LAST_STEPS: Tightening[] = [0.75, 0.7, 0.65, 0.6, FLOOR_SCALE].map(scale => ({ gaps: 0.3, scale, narrow: true }));

const isBlank = (p: LayoutParagraph) => !p.bullet && [...p.runs, ...(p.aside ?? [])].every(r => !r.text.trim() && !r.icon);

export function tightenLayout(layout: CvLayout, { gaps, scale, narrow }: Tightening): CvLayout {
  if (gaps === 1 && scale === 1 && !narrow) return layout;
  const run = (r: LayoutRun): LayoutRun => ({ ...r, size: r.size * scale, ...(r.icon && { icon: r.icon * scale }) });
  const { page } = layout;
  return {
    ...layout,
    page: narrow
      ? {
          ...page,
          marginTop: Math.min(page.marginTop, MAX_MARGIN.vertical),
          marginBottom: Math.min(page.marginBottom, MAX_MARGIN.vertical),
          marginLeft: Math.min(page.marginLeft, MAX_MARGIN.horizontal),
          marginRight: Math.min(page.marginRight, MAX_MARGIN.horizontal),
        }
      : page,
    paragraphs: layout.paragraphs
      .filter(p => !isBlank(p))
      // page: 0 drops the original's page breaks, which would force a second page.
      .map(p => ({
        ...p,
        page: 0,
        runs: p.runs.map(run),
        aside: p.aside?.map(run),
        bullet: p.bullet && { ...p.bullet, size: p.bullet.size * scale },
        spaceBefore: p.spaceBefore * gaps * scale,
        lineHeight: p.lineHeight * scale,
      })),
  };
}

/** The CV's layout, changed as little as needed for the CV, with its edits, to take at most `maxPages` pages. */
export async function fitToPages(input: LayoutDocxInput, maxPages: number): Promise<CvLayout> {
  const measure = async (layout: CvLayout) => {
    const { buffer, unplaced } = await buildLayoutPdf({ ...input, layout });
    return { fits: (await PDFDocument.load(buffer)).getPageCount() <= maxPages, unplaced };
  };
  try {
    for (const step of STEPS) {
      const layout = tightenLayout(input.layout, step);
      if ((await measure(layout)).fits) return layout;
    }

    let source = input.layout;
    const last = STEPS.at(-1)!;
    const { unplaced } = await measure(tightenLayout(source, last));
    // Bullets after the first of their block, from the end of the CV upwards.
    const extras = source.paragraphs.filter((p, i, all) => p.bullet && all[i - 1]?.bullet).reverse();
    for (const bullet of extras) {
      const without = { ...source, paragraphs: source.paragraphs.filter(p => p !== bullet) };
      const result = await measure(tightenLayout(without, last));
      if (result.unplaced > unplaced) continue; // it holds a tailored change
      source = without;
      if (result.fits) return tightenLayout(source, last);
    }

    for (const step of LAST_STEPS) {
      const layout = tightenLayout(source, step);
      if ((await measure(layout)).fits) return layout;
    }
    return tightenLayout(source, LAST_STEPS.at(-1)!);
  } catch (error) {
    if (error instanceof PdfNotSupportedError) return input.layout; // Hebrew: pages can't be measured here
    throw error;
  }
}
