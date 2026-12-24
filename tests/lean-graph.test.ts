import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { leanGraph } from "../src/view/lean-graph";

// Stand-ins for Pixi, as far as the graph uses it.
class Part {
  parent: Part | null = null;
  children: Part[] = [];
  x = 0;
  y = 0;
  alpha = 1;
  visible = true;
  eventMode = "auto";
  destroyed = 0;
  hitArea: unknown = null;
  heard: string[] = [];
  scale = { x: 1, y: 1 };
  pivot = { x: 0, y: 0, set: () => undefined };
  addChild(child: Part): Part {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  removeChild(child: Part): Part {
    child.parent = null;
    this.children.splice(this.children.indexOf(child), 1);
    return child;
  }
  on(name: string): this {
    this.heard.push(name);
    return this;
  }
  updateTransform(): void {
    for (const child of this.children) if (child.visible) child.updateTransform();
  }
  destroy(): void {
    this.destroyed++;
  }
}
class Sprite extends Part {
  tint = 0xffffff;
  width = 1;
  height = 1;
  anchor = { x: 0, y: 0, set: (x: number, y = x) => void Object.assign(this.anchor, { x, y }) };
  constructor(readonly texture: unknown) {
    super();
  }
}
class Graphics extends Part {
  tint = 0xffffff;
  drawn: string[] = [];
  beginFill = (): this => this;
  endFill = (): this => this;
  drawCircle(x: number, y: number, radius: number): this {
    this.drawn.push(`circle ${x} ${y} ${radius}`);
    return this;
  }
  drawStar(): this {
    this.drawn.push("star");
    return this;
  }
  moveTo = (): this => this;
  lineTo(): this {
    this.drawn.push("line");
    return this;
  }
}
let texts: Text[] = [];
class Text extends Sprite {
  resolution = 1;
  constructor(
    public text: string,
    public style: unknown,
  ) {
    super("own canvas");
    texts.push(this);
  }
}
let textures: Texture[] = [];
class BaseTexture {
  constructor(
    readonly source: unknown,
    readonly options: { mipmap?: unknown },
  ) {}
}
class Texture {
  static WHITE = "white";
  destroyed: unknown[] = [];
  constructor(
    readonly baseTexture: BaseTexture,
    readonly frame: Rectangle,
    readonly orig: Rectangle,
    readonly trim: Rectangle,
  ) {
    textures.push(this);
  }
  destroy(base: boolean): void {
    this.destroyed.push(base);
  }
}
class Rectangle {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly width: number,
    readonly height: number,
  ) {}
}
class Circle extends Rectangle {
  constructor(x: number, y: number, radius: number) {
    super(x, y, radius, radius);
  }
}
const pixi = () => ({ Container: Part, Sprite, Graphics, Text, Texture, BaseTexture, Rectangle, Circle, MIPMAP_MODES: { ON: 2 } });
type FakePixi = ReturnType<typeof pixi>;
const PIXI = (): FakePixi => (globalThis as unknown as { PIXI: FakePixi }).PIXI;

// Stand-ins for the graph: a renderer with notes and links that make their own Pixi parts, frame by frame.
class Note {
  rendered = false;
  circle: Graphics | null = null;
  text: Text | null = null;
  shape = "circle";
  constructor(
    readonly renderer: Renderer,
    readonly id: string,
  ) {}
  initGraphics(): boolean {
    if (this.rendered) return false;
    this.rendered = true;
    const circle = (this.circle = new (PIXI().Graphics)());
    circle.beginFill();
    if (this.shape === "star") circle.drawStar();
    else circle.drawCircle(100, 100, 100);
    circle.endFill();
    if (this.renderer.touch) circle.beginFill().drawCircle(100, 100, 500).endFill();
    circle.on("pointerdown").on("pointerover");
    this.renderer.hanger!.addChild(circle);
    const text = (this.text = new (PIXI().Text)(this.id, "small"));
    text.resolution = 2;
    text.anchor.set(0.5, 0);
    text.visible = false;
    this.renderer.hanger!.addChild(text);
    return true;
  }
  clearGraphics(): void {
    if (!this.rendered) return;
    this.rendered = false;
    for (const part of [this.circle!, this.text!]) {
      part.parent?.removeChild(part);
      part.destroy();
    }
    this.circle = this.text = null;
  }
}
class Link {
  rendered = false;
  px: Part | null = null;
  line: Sprite | null = null;
  arrow: Graphics | null = null;
  source: { rendered: boolean } = { rendered: true };
  target: { rendered: boolean } = { rendered: true };
  classes: unknown; // Pixi's classes as this link last saw them
  constructor(readonly renderer: Renderer) {}
  initGraphics(): void {
    this.classes = PIXI().Graphics;
    if (this.rendered || !this.source.rendered || !this.target.rendered) return;
    this.rendered = true;
    const px = (this.px = new (PIXI().Container)());
    this.renderer.hanger!.addChild(px);
    const line = (this.line = new (PIXI().Sprite)(PIXI().Texture.WHITE));
    line.eventMode = "none";
    line.alpha = 0.2;
    line.tint = 0x333333;
    px.addChild(line);
    const arrow = (this.arrow = new (PIXI().Graphics)());
    arrow.alpha = 0.2;
    arrow.beginFill().moveTo().lineTo().endFill();
    this.renderer.hanger!.addChild(arrow);
  }
  render(): void {
    if (!this.rendered) return;
    const { px, line, arrow } = this;
    line!.alpha = 0.5;
    line!.visible = true;
    arrow!.visible = this.renderer.fShowArrow;
    px!.x = 10;
    px!.y = 20;
    px!.pivot.set();
    line!.x = 0;
    line!.y = -1;
    line!.width = 30;
    line!.height = 2;
    line!.tint = 0x777777;
    if (arrow!.visible) arrow!.scale.x = arrow!.scale.y = 3;
  }
  clearGraphics(): void {
    if (!this.rendered) return;
    this.rendered = false;
    this.px!.parent?.removeChild(this.px!);
    this.px!.destroy();
    this.line!.destroy();
    this.line!.visible = false;
    this.arrow!.parent?.removeChild(this.arrow!);
    this.arrow!.destroy();
    this.px = this.line = this.arrow = null;
  }
}
class Renderer {
  px: { renderer: { on(name: string, listen: () => void): void; done(): void } } | null = null;
  hanger: Part | null = null;
  nodes: Note[] = [];
  links: Link[] = [];
  scale = 1;
  fShowArrow = false;
  touch = false;
  attributes: unknown;
  initGraphics(canvas: HTMLCanvasElement): void {
    this.attributes = canvas.getContext("webgl2", { antialias: true, stencil: true, alpha: true });
    const listeners: (() => void)[] = [];
    this.px = { renderer: { on: (name, listen) => void (name === "postrender" && listeners.push(listen)), done: () => listeners.forEach((listen) => listen()) } };
    this.hanger = new Part();
  }
  destroyGraphics(): void {
    this.hanger = null;
    for (const part of [...this.links, ...this.nodes]) part.clearGraphics();
    this.px = null;
  }
  setData(data: { notes: string[]; links: number }): void {
    for (const id of data.notes) if (!this.nodes.some((n) => n.id === id)) this.nodes.push(new Note(this, id));
    while (this.links.length < data.links) this.links.push(new Link(this));
  }
  setRenderOptions(options: { showArrow?: boolean }): void {
    if (typeof options.showArrow === "boolean") this.fShowArrow = options.showArrow;
  }
  frame(): void {
    for (const part of [...this.nodes, ...this.links]) part.initGraphics();
    for (const link of this.links) link.render();
    if (this.hanger!.visible) this.hanger!.updateTransform();
    this.px!.renderer.done();
  }
}

// The canvas of the graph: it gives back what the graph asks for. The shapes are drawn on canvases too.
const canvas = () => ({ width: 800, height: 600, getContext: (_kind: string, attributes: unknown) => attributes }) as unknown as HTMLCanvasElement;
const pen = { beginPath: () => undefined, arc: () => undefined, moveTo: () => undefined, lineTo: () => undefined, fill: () => undefined, rect: () => undefined, fillStyle: "" };

const FEW = { notes: ["a", "b"], links: 1 };
function graph(small: boolean, data = FEW, before?: (r: Renderer) => void): Renderer {
  const renderer = new Renderer();
  before?.(renderer);
  leanGraph(renderer, small);
  renderer.initGraphics(canvas());
  renderer.setData(data);
  renderer.frame();
  return renderer;
}
const inPicture = (renderer: Renderer, kind: new (...args: never[]) => Part) => renderer.hanger!.children.filter((c) => c instanceof kind);

beforeEach(() => {
  texts = [];
  textures = [];
  vi.stubGlobal("PIXI", pixi());
  vi.stubGlobal("createEl", () => ({ width: 0, height: 0, getContext: () => pen }));
});
afterEach(() => vi.unstubAllGlobals());

describe("dots", () => {
  test("all have the same picture, and none has a shape of its own", () => {
    const renderer = graph(true);
    const dots = renderer.nodes.map((n) => n.circle as unknown as Sprite);
    expect(dots[0]).toBeInstanceOf(Sprite);
    expect(dots[0]!.texture).toBeInstanceOf(Texture);
    expect(dots[1]!.texture).toBe(dots[0]!.texture);
    expect(inPicture(renderer, Graphics)).toEqual([]);
  });

  test("are as wide as Obsidian's circle, with a soft border around it", () => {
    const { orig, trim } = (graph(true).nodes[0]!.circle as unknown as { texture: Texture }).texture;
    expect([orig.width, orig.height]).toEqual([200, 200]);
    expect(trim.x).toBeLessThan(0);
    expect(trim.x * 2 + trim.width).toBeCloseTo(200);
  });

  test("keep the wide circle around them for a finger, without drawing it", () => {
    const renderer = graph(true, FEW, (r) => (r.touch = true));
    expect(renderer.nodes[0]!.circle!.hitArea).toEqual(new Circle(100, 100, 500));
    expect(graph(true).nodes[0]!.circle!.hitArea).toEqual(new Circle(100, 100, 100));
  });

  test("listen as Obsidian's circle does", () => {
    expect(graph(true).nodes[0]!.circle!.heard).toEqual(["pointerdown", "pointerover"]);
  });
});

describe("links", () => {
  test("are one part each, and Obsidian moves and colours it as before", () => {
    const renderer = graph(true);
    const { px, line } = renderer.links[0]!;
    const sprite = px as Sprite;
    expect(sprite).toBeInstanceOf(Sprite);
    expect(sprite.children).toEqual([]);
    expect(sprite).toMatchObject({ x: 10, y: 20, width: 30, height: 2, alpha: 0.5, tint: 0x777777, visible: true, eventMode: "none" });
    expect(sprite.anchor).toMatchObject({ x: 0, y: 0.5 });
    line!.visible = false;
    expect(sprite.visible).toBe(false);
    expect(line).toMatchObject({ alpha: 0.5, tint: 0x777777, visible: false });
  });

  test("start with the colour and the faintness that Obsidian gives them", () => {
    const renderer = graph(true, { notes: [], links: 0 });
    renderer.setData({ notes: [], links: 1 });
    renderer.links[0]!.initGraphics();
    expect(renderer.links[0]!.px).toMatchObject({ alpha: 0.2, tint: 0x333333 });
  });

  test("have soft edges on a small device, where the page is not smoothed, and Obsidian's plain line elsewhere", () => {
    expect((graph(true).links[0]!.px as Sprite).texture).toBeInstanceOf(Texture);
    expect((graph(false).links[0]!.px as Sprite).texture).toBe(Texture.WHITE);
  });

  test("have no arrow while arrows are off", () => {
    const renderer = graph(false, { notes: ["a"], links: 3 });
    // One dot, one label and three lines.
    expect(renderer.hanger!.children.length).toBe(5);
  });

  test("get their arrows when arrows are switched on, and lose them when they are switched off", () => {
    const renderer = graph(false, { notes: [], links: 2 });
    renderer.setRenderOptions({ showArrow: true });
    renderer.frame();
    expect(renderer.hanger!.children.length).toBe(4);
    const arrow = renderer.links[0]!.arrow as unknown as Sprite;
    expect(arrow.texture).toBe((renderer.links[1]!.arrow as unknown as Sprite).texture);
    expect(arrow).toMatchObject({ visible: true, scale: { x: 3, y: 3 } });
    // The tip is where Obsidian puts the arrow.
    expect(arrow.anchor).toMatchObject({ x: 1, y: 0.5 });
    renderer.setRenderOptions({ showArrow: false });
    renderer.frame();
    expect(renderer.hanger!.children.length).toBe(2);
  });

  test("that wait for their notes cost nothing, and are made light when the notes are there", () => {
    const renderer = graph(false, { notes: [], links: 0 });
    renderer.setData({ notes: [], links: 1 });
    const link = renderer.links[0]!;
    link.target = { rendered: false };
    renderer.frame();
    expect(link.classes).toBe(Graphics); // Pixi's classes were not replaced for it.
    expect(link.px).toBeNull();
    link.target = { rendered: true };
    renderer.frame();
    expect(link.px).toBeInstanceOf(Sprite);
  });

  test("stay as they are when another option changes", () => {
    const renderer = graph(false);
    const line = renderer.links[0]!.px;
    renderer.setRenderOptions({});
    renderer.setRenderOptions({ showArrow: false });
    renderer.frame();
    expect(renderer.links[0]!.px).toBe(line);
  });
});

describe("labels", () => {
  const many = { notes: Array.from({ length: 500 }, (_, i) => `n${i}`), links: 0 };
  const look = (renderer: Renderer, from: number, to: number) => {
    renderer.nodes.forEach((n, i) => (n.text!.visible = i >= from && i < to));
    renderer.frame();
  };
  const kept = () => texts.filter((t) => t.destroyed === 0).length;

  test("are drawn only when they are seen", () => {
    const renderer = graph(true, many);
    expect(texts.length).toBe(0);
    look(renderer, 0, 3);
    expect(texts.map((t) => t.text)).toEqual(["n0", "n1", "n2"]);
    expect(texts[0]).toMatchObject({ style: "small", eventMode: "none", anchor: { x: 0.5, y: 0 } });
    renderer.frame();
    expect(texts.length).toBe(3);
  });

  test("that were not seen for the longest time are dropped first, above the limit", () => {
    const renderer = graph(true, many);
    look(renderer, 0, 80);
    look(renderer, 80, 160);
    expect(kept()).toBe(100);
    expect(texts.findIndex((t) => t.destroyed === 0)).toBe(60);
    // Seen again: the ones that are still there are not drawn a second time.
    look(renderer, 60, 160);
    expect(texts.length).toBe(160);
    look(renderer, 0, 1);
    expect(texts.length).toBe(161);
  });

  test("take the canvas of a label that is long out of view, instead of a new one", () => {
    const renderer = graph(true, many);
    for (let i = 0; i < 48; i++) look(renderer, i * 10, i * 10 + 10);
    // The limit, and the few that came before anything was out of view for long enough.
    expect(texts.length).toBeLessThanOrEqual(110);
    const shown = (n: Note) => (n.text!.children as Text[])[0]!;
    for (const n of renderer.nodes.slice(470, 480)) expect(shown(n)).toMatchObject({ text: n.id, style: "small", destroyed: 0, resolution: 2, parent: n.text });
    expect(new Set(renderer.nodes.slice(470, 480).map(shown)).size).toBe(10);
    // The one that gave its canvas away draws itself again.
    look(renderer, 0, 1);
    expect(shown(renderer.nodes[0]!).text).toBe("n0");
  });

  test("in view are never dropped", () => {
    const renderer = graph(true, many);
    look(renderer, 0, 400);
    expect(kept()).toBe(400);
    look(renderer, 400, 500);
    expect(kept()).toBe(100);
  });

  test("stay longer on a computer", () => {
    const renderer = graph(false, many);
    look(renderer, 0, 450);
    look(renderer, 450, 451);
    expect(kept()).toBe(400);
  });

  test("take a new style, also while they are not drawn", () => {
    const renderer = graph(true, many);
    look(renderer, 0, 1);
    for (const i of [0, 1]) (renderer.nodes[i]!.text as { style: unknown }).style = "large";
    look(renderer, 0, 2);
    expect(texts.map((t) => t.style)).toEqual(["large", "large"]);
  });

  // Obsidian makes a label smaller by the root of the graph's scale, and gives the one under the pointer its full size.
  const far = (renderer: Renderer, scale: number) => {
    renderer.scale = scale;
    for (const n of renderer.nodes) n.text!.scale.x = Math.sqrt(1 / scale);
  };
  test("have fewer pixels on a small device while they are shown small, and all of them otherwise", () => {
    const renderer = graph(true, many);
    far(renderer, 0.5);
    look(renderer, 0, 2);
    expect(texts.map((t) => t.resolution)).toEqual([1, 1]);
    renderer.nodes[0]!.text!.scale.x = 2;
    renderer.frame();
    expect(texts.map((t) => t.resolution)).toEqual([2, 1]);
    far(renderer, 0.9);
    look(renderer, 0, 3);
    expect(texts.map((t) => t.resolution)).toEqual([2, 2, 2]);
    // Far away again: not drawn anew.
    far(renderer, 0.5);
    renderer.frame();
    expect(texts.map((t) => t.resolution)).toEqual([2, 2, 2]);
  });

  test("always have all their pixels on a computer", () => {
    const renderer = graph(false, many);
    far(renderer, 0.25);
    look(renderer, 0, 1);
    expect(texts[0]!.resolution).toBe(2);
  });

  test("go with their note", () => {
    const renderer = graph(true);
    look(renderer, 0, 1);
    renderer.nodes[0]!.clearGraphics();
    expect(texts[0]!.destroyed).toBe(1);
    renderer.frame();
    expect(kept()).toBe(0);
  });
});

describe("the page", () => {
  test("is not smoothed on a small device, because that takes four times the memory of the picture", () => {
    expect(graph(true).attributes).toEqual({ antialias: false, depth: false, stencil: false, alpha: true });
    expect(graph(false).attributes).toEqual({ antialias: true, stencil: true, alpha: true });
  });

  test("gives its pictures back when it closes, once, and a new one makes its own", () => {
    const renderer = graph(true);
    const first = [...textures];
    expect(first.length).toBeGreaterThan(0);
    renderer.destroyGraphics();
    renderer.destroyGraphics();
    expect(first.map((t) => t.destroyed)).toEqual(first.map(() => [true]));
    renderer.initGraphics(canvas());
    renderer.frame();
    expect((renderer.nodes[0]!.circle as unknown as Sprite).texture).not.toBe(first[0]);
    expect(renderer.nodes[0]!.circle).toMatchObject({ destroyed: 0 });
  });

  test("empties its canvas before Obsidian lets go of it, because its memory comes back late otherwise", () => {
    const renderer = new Renderer();
    const sizes: number[][] = [];
    const own = canvas();
    const { destroyGraphics } = renderer;
    renderer.destroyGraphics = () => {
      sizes.push([own.width, own.height]);
      destroyGraphics.call(renderer);
    };
    leanGraph(renderer, false);
    renderer.initGraphics(own);
    expect([own.width, own.height]).toEqual([800, 600]);
    renderer.destroyGraphics();
    expect(sizes).toEqual([[0, 0]]);
  });

  test("leaves Pixi as it was for everyone else", () => {
    const before = { ...PIXI() };
    graph(true);
    expect({ ...PIXI() }).toEqual(before);
  });

  test("notes that come later are drawn the same way", () => {
    const renderer = graph(true);
    renderer.setData({ notes: ["a", "b", "c"], links: 2 });
    renderer.frame();
    expect(renderer.nodes[2]!.circle).toBeInstanceOf(Sprite);
    expect(renderer.links[1]!.px).toBeInstanceOf(Sprite);
  });
});

describe("a graph that is not what this file knows", () => {
  test("is drawn by Obsidian alone", () => {
    const renderer = graph(true, FEW, (r) => {
      const { setData } = r;
      r.setData = function (data) {
        setData.call(r, data);
        r.nodes[1]!.shape = "star";
      };
    });
    const before = { ...PIXI() };
    expect((renderer.nodes[1]!.circle as unknown as Graphics).drawn).toEqual(["star"]);
    expect(renderer.nodes[1]!.text).toBeInstanceOf(Text);
    expect(renderer.links[0]!.arrow).toBeInstanceOf(Graphics);
    expect(PIXI()).toEqual(before);
    expect(PIXI().Graphics).toBe(Graphics);
  });

  test("still gets its arrows when they are switched on later", () => {
    const renderer = graph(true, { notes: ["a"], links: 1 });
    expect(renderer.links[0]!.arrow).not.toBeInstanceOf(Graphics);
    // A note of an unknown shape comes later: from now on Obsidian draws alone.
    renderer.setData({ notes: ["a", "b"], links: 1 });
    renderer.nodes[1]!.shape = "star";
    renderer.frame();
    renderer.setRenderOptions({ showArrow: true });
    renderer.frame();
    expect(renderer.links[0]!.arrow).toBeInstanceOf(Graphics);
  });

  test("does not stop the page from opening", () => {
    for (const odd of [undefined, null, {}, { initGraphics: 1, setData: 2 }]) expect(() => leanGraph(odd, true)).not.toThrow();
  });

  test("without Pixi's parts, nothing is replaced", () => {
    vi.stubGlobal("PIXI", { ...pixi(), BaseTexture: undefined });
    const renderer = graph(true);
    expect(renderer.nodes[0]!.circle).toBeInstanceOf(Graphics);
    expect(renderer.links[0]!.px).toBeInstanceOf(Part);
  });
});
