import type { FittedType } from "./fitted-type";
import { heightOverLine, isSlab, lossScale, type Box } from "./geometry";
import { LIMIT } from "./machine";
import { usd } from "./money";
import type { Scene } from "./scene";
import { Tweens } from "./tweens";

export interface StageNodes {
  readonly stage: HTMLElement;
  readonly field: HTMLElement;
  readonly above: HTMLElement;
  readonly moneySlab: HTMLElement;
  readonly money: HTMLElement;
  readonly yours: HTMLElement;
  readonly moneyYours: HTMLElement;
  readonly ghost: HTMLElement;
  readonly word: HTMLElement;
  readonly lossUnder: HTMLElement;
  readonly lossUnderSlab: HTMLElement;
  readonly lossUnderFigure: HTMLElement;
  readonly lossOver: HTMLElement;
  readonly lossOverSlab: HTMLElement;
  readonly lossOverFigure: HTMLElement;
  readonly brake: HTMLElement;
  readonly handle: HTMLElement;
  readonly prompt: HTMLElement;
  readonly fuse: HTMLElement;
}

const SLAB_PAD = 16;
const MIN_GRIP = 44;
/** On a narrow stage a figure may be squeezed this far past the font's narrowest cut, and no further. */
const SQUEEZE = 1.15;

/** Draws a scene. It owns motion and pixels, and knows nothing about the Agent. */
export class StagePainter {
  box: Box = { gutter: 0, width: 0, field: 1, zone: 1, slab: false };
  readonly tweens = new Tweens();
  private ghostText = "";

  constructor(
    private readonly nodes: StageNodes,
    private readonly type: FittedType,
  ) {}

  measure(): void {
    const { stage, field, above } = this.nodes;
    const gutter = Number.parseFloat(getComputedStyle(field).getPropertyValue("padding-left"));
    const width = stage.clientWidth - 2 * gutter;
    const height = field.clientHeight;
    this.box = { gutter, width, field: height, zone: above.clientHeight, slab: isSlab(width, height) };
    stage.dataset.slab = String(this.box.slab);
  }

  draw(scene: Scene, fuse: number, now: number): void {
    const loss = this.drawLoss(scene, now);
    const height = this.drawMoney(scene, loss, now);
    this.drawAsk(scene, now);

    const { handle, prompt, fuse: burning } = this.nodes;
    handle.style.height = `${Math.max(MIN_GRIP, height)}px`;
    prompt.style.transform = `translateY(${-height}px)`;
    burning.style.transform = `scaleX(${this.tweens.calm && scene.grabbable ? 1 : fuse})`;
  }

  private drawMoney(scene: Scene, lossHeight: number, now: number): number {
    const { nodes, type, tweens, box } = this;
    const { gutter: x, width, field } = box;
    const shown = scene.live
      ? tweens.snap("money", scene.money)
      : tweens.to("money", scene.money, scene.loss ? 420 : 620, now);
    const height = Math.min((shown / LIMIT) * field, field - lossHeight - (lossHeight > 0 ? 8 : 0));
    const text = usd(shown);
    const yours = scene.yours ? tweens.to("yours", 1, 420, now) : tweens.snap("yours", 0);
    nodes.yours.style.clipPath = `inset(${(1 - yours) * 100}% 0 0 0)`;

    if (box.slab) {
      this.drawSlab(nodes.moneySlab, nodes.money, text, { top: field - height, height, width, textAt: "top" });
      const natural = type.naturalHeight(text, width) * SQUEEZE;
      type.draw(nodes.moneyYours, text, { x, y: field - SLAB_PAD, width, height: yours ? natural : 0 });
    } else {
      // Two extra pixels hide the hairline where the digits meet the floor.
      const ink = { x, y: field + 2, width, height: height > 0 ? height + 2 : 0 };
      type.draw(nodes.money, text, ink);
      type.draw(nodes.moneyYours, text, yours ? ink : { ...ink, height: 0 });
    }
    return height;
  }

  /** The ask, in outline, and the refusal both stand on the line. */
  private drawAsk(scene: Scene, now: number): void {
    const { nodes, type, tweens, box } = this;
    const { gutter: x, width, zone, slab } = box;
    let over: number;
    if (scene.ghost === null) {
      over = tweens.to("ghost", 0, 120, now);
    } else {
      const asked = heightOverLine(scene.ghost, box);
      over = scene.ghostStands
        ? tweens.to("ghost", Math.max(asked, zone * 0.6), 200, now)
        : tweens.snap("ghost", asked);
      this.ghostText = usd(scene.ghost);
    }
    const tallest = slab && this.ghostText ? type.naturalHeight(this.ghostText, width) * SQUEEZE : zone;
    const height = Math.min(tallest, Math.max(over, zone * 0.5));
    type.draw(nodes.ghost, this.ghostText || "$0", {
      x,
      y: zone + Math.max(0, height - over),
      width,
      height: over < 1 ? 0 : height,
    });

    const room = slab ? Math.min(zone - 10, type.naturalHeight("Refused", width, true) * SQUEEZE) : zone - 10;
    const rise = scene.refused ? tweens.to("word", room, 260, now, 90) : tweens.snap("word", 0);
    type.draw(nodes.word, "Refused", { x, y: zone + 2, width, height: rise }, true);
  }

  /** The loss hangs from the line and grows down past the brake. Returns how far down it reaches. */
  private drawLoss(scene: Scene, now: number): number {
    const { nodes, type, tweens, box } = this;
    const { gutter: x, width, field, slab } = box;
    if (!scene.loss) tweens.snap("loss", 0);
    const shown = scene.loss ? tweens.to("loss", scene.loss.amount, 900, now) : 0;
    const scale = scene.loss ? lossScale(scene.loss.brake, scene.loss.amount, box) : 0;
    const height = shown * scale;
    const brakeAt = scene.loss ? scene.loss.brake * scale : 0;
    const text = `\u2212${usd(shown)}`;

    nodes.brake.style.transform = `translateY(${brakeAt}px)`;
    nodes.lossUnder.style.clipPath = `inset(0 0 ${field - brakeAt}px 0)`;
    nodes.lossOver.style.clipPath = `inset(${brakeAt}px 0 0 0)`;
    if (slab) {
      const place = { top: 0, height, width: width * 0.62, textAt: "bottom" } as const;
      this.drawSlab(nodes.lossUnderSlab, nodes.lossUnderFigure, text, place);
      this.drawSlab(nodes.lossOverSlab, nodes.lossOverFigure, text, place);
    } else {
      const ink = { x, y: height, width: width * 0.74, height };
      type.draw(nodes.lossUnderFigure, text, ink);
      type.draw(nodes.lossOverFigure, text, ink);
    }
    return height;
  }

  /** A solid block with its amount cut out at one end. */
  private drawSlab(
    slab: HTMLElement,
    figure: HTMLElement,
    text: string,
    place: { readonly top: number; readonly height: number; readonly width: number; readonly textAt: "top" | "bottom" },
  ): void {
    const { top, height, width, textAt } = place;
    slab.style.width = `${width}px`;
    slab.style.height = `${Math.max(0, height)}px`;
    slab.style.transform = `translateY(${top}px)`;
    const inner = width - 2 * SLAB_PAD;
    const cap = Math.min(this.type.naturalHeight(text, inner) * SQUEEZE, height - 2 * SLAB_PAD);
    this.type.draw(figure, text, {
      x: this.box.gutter + SLAB_PAD,
      y: textAt === "top" ? top + SLAB_PAD + cap : top + height - SLAB_PAD,
      width: inner,
      height: cap < 12 ? 0 : cap,
    });
  }
}
