import 'server-only';
import { PDFDocument } from 'pdf-lib';
import type { CvLayout, LayoutRun } from '@/server/cv/layout';
import type { LayoutDocxInput } from './layout-docx';
import { buildLayoutPdf, PdfNotSupportedError } from './layout-pdf';

/**
 * Keeps a tailored CV within its original number of pages. If it spills over, blank space goes first (empty
 * lines and the gaps above paragraphs); only then are text and line height shrunk a little at a time. Pages are
 * counted on the PDF build, whose standard fonts are usually no narrower than the CV's own, and the same
 * tightened layout is used for the DOCX.
 */

export interface Tightening {
  /** Share of the gaps above paragraphs that is kept. */
  gaps: number;
  /** Text size and line height. */
  scale: number;
}

/** Below this the text gets noticeably small: a CV that still doesn't fit is left to run over. */
export const MIN_SCALE = 0.85;
const NONE: Tightening = { gaps: 1, scale: 1 };
const STEPS: Tightening[] = [
  NONE,
  { gaps: 0.6, scale: 1 },
  { gaps: 0.3, scale: 1 },
  ...[0.97, 0.94, 0.91, 0.88, MIN_SCALE].map(scale => ({ gaps: 0.3, scale })),
];

const isBlank = (p: CvLayout['paragraphs'][number]) => !p.bullet && [...p.runs, ...(p.aside ?? [])].every(r => !r.text.trim() && !r.icon);

export function tightenLayout(layout: CvLayout, { gaps, scale }: Tightening): CvLayout {
  if (gaps === 1 && scale === 1) return layout;
  const run = (r: LayoutRun): LayoutRun => ({ ...r, size: r.size * scale, ...(r.icon && { icon: r.icon * scale }) });
  return {
    ...layout,
    paragraphs: layout.paragraphs
      // Empty lines go; one that starts a page of the original stays, so the page break isn't lost.
      .filter((p, i) => !isBlank(p) || p.page !== (layout.paragraphs[i - 1]?.page ?? 0))
      .map(p => ({
        ...p,
        runs: p.runs.map(run),
        aside: p.aside?.map(run),
        bullet: p.bullet && { ...p.bullet, size: p.bullet.size * scale },
        spaceBefore: p.spaceBefore * gaps * scale,
        lineHeight: p.lineHeight * scale,
      })),
  };
}

/** The gentlest tightening at which the CV, with its edits, takes at most `maxPages` pages. */
export async function fitTightening(input: LayoutDocxInput, maxPages: number): Promise<Tightening> {
  try {
    for (const step of STEPS) {
      const { buffer } = await buildLayoutPdf({ ...input, layout: tightenLayout(input.layout, step) });
      if ((await PDFDocument.load(buffer)).getPageCount() <= maxPages) return step;
    }
    return STEPS.at(-1)!;
  } catch (error) {
    if (error instanceof PdfNotSupportedError) return NONE; // Hebrew: pages can't be measured here
    throw error;
  }
}
