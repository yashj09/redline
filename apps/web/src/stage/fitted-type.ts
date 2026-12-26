import "./figure.css";

/**
 * Type as a measure. A figure is fitted to an exact width and height: the size sets
 * the height, and the font's width axis fills the row.
 */
const STRETCHES = [62, 75, 87.5, 100, 112.5, 125] as const;
const NARROWEST = STRETCHES[0];
const WIDEST = STRETCHES[STRETCHES.length - 1]!;
const GLYPHS = "$0123456789.,\u2212Refusd";
const PROBE = 200;
const FAMILY = "Archivo";
/** Small enough that a comma beside giant digits still reads as one. */
const COMMA_SCALE = 0.8;

interface Glyph {
  readonly advances: readonly number[];
  readonly left: number;
  readonly right: number;
}

export interface Fit {
  /** Bottom-left corner of the ink. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class FittedType {
  private readonly glyphs = new Map<string, Glyph>();
  private readonly cap: number;
  private readonly ascender: number;
  private readonly baseline: number;
  /** The dollar sign and the comma reach under the digits, so they are scaled and lifted to stand level with them. */
  private readonly lifted: ReadonlyMap<string, { readonly scale: number; readonly lift: number }>;

  constructor() {
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = `900 ${PROBE}px ${FAMILY}`;
    const advances = measureAdvances();
    for (const glyph of GLYPHS) {
      const metrics = context.measureText(glyph);
      this.glyphs.set(glyph, {
        advances: advances.get(glyph)!,
        left: -metrics.actualBoundingBoxLeft / PROBE,
        right: (metrics.width - metrics.actualBoundingBoxRight) / PROBE,
      });
    }
    const digit = context.measureText("5");
    const dollar = context.measureText("$");
    this.cap = digit.actualBoundingBoxAscent / PROBE;
    this.ascender = context.measureText("d").actualBoundingBoxAscent / PROBE;
    this.baseline = 0.5 + (digit.fontBoundingBoxAscent - digit.fontBoundingBoxDescent) / PROBE / 2;
    this.lifted = new Map([
      ["$", {
        scale: digit.actualBoundingBoxAscent / (dollar.actualBoundingBoxAscent + dollar.actualBoundingBoxDescent),
        lift: dollar.actualBoundingBoxDescent / PROBE,
      }],
      [",", { scale: COMMA_SCALE, lift: context.measureText(",").actualBoundingBoxDescent / PROBE }],
    ]);
  }

  /** The height at which this text fills a width without being squeezed past the font's own narrowest cut. */
  naturalHeight(text: string, width: number, word = false): number {
    return (width / this.widths(text)[0]!) * this.riseOf(word);
  }

  draw(node: HTMLElement, text: string, { x, y, width, height }: Fit, word = false): void {
    if (height < 1) {
      node.style.visibility = "hidden";
      return;
    }
    const size = height / this.riseOf(word);
    const wanted = width / size;
    const widths = this.widths(text);
    const stretch = stretchFor(wanted, widths);
    const reached = Math.min(widths[widths.length - 1]!, Math.max(widths[0]!, wanted));
    const squeeze = wanted / reached;
    const lead = this.edge(text[0]!, "left") * Math.min(0.9, stretch / 100);

    if (node.dataset.text !== text) this.spell(node, text);
    node.style.visibility = "visible";
    node.style.fontSize = `${size}px`;
    node.style.fontStretch = `${stretch}%`;
    node.style.transform =
      `translate(${x - lead * size * squeeze}px, ${y - this.baseline * size}px) scaleX(${squeeze})`;
  }

  private riseOf(word: boolean): number {
    return word ? this.ascender : this.cap;
  }

  private scaleOf(glyph: string): number {
    return this.lifted.get(glyph)?.scale ?? 1;
  }

  private edge(glyph: string, side: "left" | "right"): number {
    return this.glyphs.get(glyph)![side] * this.scaleOf(glyph);
  }

  /** Ink width of the text at each stretch, for a font size of one pixel. */
  private widths(text: string): number[] {
    const edges = this.edge(text[0]!, "left") + this.edge(text.at(-1)!, "right");
    return STRETCHES.map((stretch, i) => {
      const advance = [...text].reduce(
        (sum, glyph) => sum + this.glyphs.get(glyph)!.advances[i]! * this.scaleOf(glyph),
        0,
      );
      return advance - edges * Math.min(0.9, stretch / 100);
    });
  }

  private spell(node: HTMLElement, text: string): void {
    node.dataset.text = text;
    node.replaceChildren(
      ...[...text].map((glyph) => {
        const span = document.createElement("span");
        span.textContent = glyph;
        const lifted = this.lifted.get(glyph);
        if (lifted) {
          span.style.fontSize = `${lifted.scale}em`;
          span.style.transform = `translateY(${-lifted.lift}em)`;
        }
        return span;
      }),
    );
  }
}

function stretchFor(wanted: number, widths: readonly number[]): number {
  if (wanted <= widths[0]!) return NARROWEST;
  const above = widths.findIndex((width) => width >= wanted);
  if (above < 1) return WIDEST;
  const share = (wanted - widths[above - 1]!) / (widths[above]! - widths[above - 1]!);
  return STRETCHES[above - 1]! + share * (STRETCHES[above]! - STRETCHES[above - 1]!);
}

/** Canvas text only knows named widths, so the width axis is measured on real elements. */
function measureAdvances(): Map<string, number[]> {
  const probe = document.createElement("div");
  probe.className = "figure";
  probe.style.fontSize = `${PROBE}px`;
  const spans = [...GLYPHS].map((glyph) =>
    STRETCHES.map((stretch) => {
      const span = document.createElement("span");
      span.textContent = glyph;
      span.style.fontStretch = `${stretch}%`;
      return span;
    }),
  );
  probe.append(...spans.flat());
  document.body.append(probe);
  const advances = new Map(
    [...GLYPHS].map((glyph, i) => [glyph, spans[i]!.map((span) => span.getBoundingClientRect().width / PROBE)]),
  );
  probe.remove();
  return advances;
}

/** Waits for the font the figures are measured from, but not forever. */
export async function loadFigureFont(): Promise<void> {
  const patience = new Promise((resolve) => setTimeout(resolve, 2_500));
  await Promise.race([document.fonts.load(`900 ${PROBE}px ${FAMILY}`, GLYPHS), patience]).catch(() => undefined);
}
