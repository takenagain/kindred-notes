// Obsidian draws its graph with Pixi, and gives every note and every link parts of its own: a circle with its own
// buffers on the graphics chip, a label with its own canvas, an arrow also while arrows are off. A large vault then
// takes several hundred MB, the buffers of the circles stay behind after the page closes, and an iPad stops the app.
//
// Here the notes and links of our own pages are made of light parts: all dots share one picture, all lines another,
// a label has a canvas only while it is in view, and there are arrows only while they are on. Obsidian's own code
// still makes, moves, colours and removes the parts. For the moment in which it makes them, Pixi's classes are replaced by
// the light ones. A graph with parts that this file does not know is drawn by Obsidian alone.

// The parts of Pixi 7 that are used here. Obsidian has it as a global.
interface Part {
  alpha: number;
  visible: boolean;
  eventMode: string;
  hitArea: unknown;
  scale: { x: number };
  addChild(child: unknown): unknown;
  removeChild(child: unknown): unknown;
  updateTransform(): void;
  destroy(): void;
}
interface SpritePart extends Part {
  anchor: { set(x: number, y: number): void };
  tint: number;
  width: number;
  height: number;
}
interface TextPart extends SpritePart {
  resolution: number;
  style: unknown;
}
interface Picture {
  destroy(base: boolean): void;
}
interface Pixi {
  Container: new () => Part;
  Sprite: new (texture: unknown) => SpritePart;
  Text: new (text: string, style: unknown) => TextPart;
  Circle: new (x: number, y: number, radius: number) => unknown;
  Rectangle: new (x: number, y: number, width: number, height: number) => unknown;
  BaseTexture: new (source: HTMLCanvasElement, options: object) => unknown;
  Texture: (new (base: unknown, frame: unknown, orig: unknown, trim: unknown) => Picture) & { WHITE: unknown };
  MIPMAP_MODES: { ON: unknown };
}
type Classes = Partial<Record<"Container" | "Sprite" | "Graphics" | "Text", unknown>>;

// The parts of Obsidian's graph.
interface Drawn {
  rendered: boolean;
  source?: Drawn; // the two notes of a link
  target?: Drawn;
  initGraphics(): unknown;
  clearGraphics(): void;
}
interface Graph {
  px: { renderer: { on(event: "postrender", listen: () => void): unknown } } | null;
  hanger: (Part & { children: unknown[] }) | null; // the part that holds the dots, lines, arrows and labels
  nodes: Drawn[];
  links: Drawn[];
  scale: number;
  fShowArrow: boolean;
  initGraphics(canvas: HTMLCanvasElement): void;
  destroyGraphics(): void;
  setData(data: unknown): void;
  setRenderOptions(options: unknown): void;
}

function pixi(): Pixi {
  return (globalThis as unknown as { PIXI: Pixi }).PIXI;
}

// So many labels keep their canvas, also out of view: to go back to them then costs nothing.
const LABELS = { small: 100, large: 400 };

// `small`: a device with little memory, that is a phone or a tablet.
export function leanGraph(renderer: unknown, small: boolean): void {
  const graph = renderer as Graph | null | undefined;
  if (!graph || [graph.initGraphics, graph.destroyGraphics, graph.setData, graph.setRenderOptions].some((f) => typeof f !== "function")) return;
  const { initGraphics, destroyGraphics, setData, setRenderOptions } = graph;
  let parts: LightParts | undefined;
  let use = false;
  let page: HTMLCanvasElement | undefined;

  graph.initGraphics = (canvas) => {
    page = canvas;
    if (small) withoutSmoothing(canvas);
    initGraphics.call(graph, canvas);
    try {
      parts = lightParts(graph, small);
      use = true;
    } catch {
      use = false; // Not the Pixi that this file knows: Obsidian draws alone.
    }
  };
  graph.destroyGraphics = () => {
    // An empty canvas gives its memory back now, and not at some later time.
    if (page) page.width = page.height = 0;
    page = undefined;
    destroyGraphics.call(graph);
    parts?.destroy();
    parts = undefined;
    use = false;
  };

  // Obsidian's own way of making the parts of a note or a link, with the light classes. When it does something that
  // they do not know, what it has made so far is taken back, and from there on it works with its own classes.
  // It asks every link in every frame, and a link that waits for one of its notes makes nothing.
  const making = (classes: () => Classes) =>
    function (this: Drawn): unknown {
      const make = (Object.getPrototypeOf(this) as Drawn).initGraphics;
      const { hanger } = graph;
      const waits = this.source?.rendered === false || this.target?.rendered === false;
      if (!use || !hanger || this.rendered || waits) return make.call(this);
      const before = hanger.children.length;
      try {
        return withClasses(classes(), () => make.call(this));
      } catch {
        use = false;
        for (const child of hanger.children.slice(before)) hanger.removeChild(child);
        this.rendered = false;
        return make.call(this);
      }
    };
  const makeNote = making(() => parts!.note);
  const makeLink = making(() => (graph.fShowArrow ? parts!.linkWithArrow : parts!.link));
  graph.setData = (data) => {
    setData.call(graph, data);
    for (const note of graph.nodes) note.initGraphics = makeNote;
    for (const link of graph.links) link.initGraphics = makeLink;
  };

  // The next frame makes the links again, with or without arrows. Also when Obsidian draws alone by now: links from
  // before that may be light ones.
  graph.setRenderOptions = (options) => {
    const before = graph.fShowArrow;
    setRenderOptions.call(graph, options);
    if (graph.fShowArrow !== before) for (const link of graph.links) link.clearGraphics();
  };
}

// Smooth edges take four times the memory of the picture (120 MB on an iPad), and the light parts have soft edges of
// their own. Nothing in the graph uses the depth and the stencil. Pixi writes a warning about the stencil to the console.
function withoutSmoothing(canvas: HTMLCanvasElement): void {
  const getContext = canvas.getContext.bind(canvas) as (kind: string, attributes?: object) => unknown;
  canvas.getContext = ((kind: string, attributes?: object) => getContext(kind, { ...attributes, antialias: false, depth: false, stencil: false })) as typeof canvas.getContext;
}

function withClasses<T>(classes: Classes, run: () => T): T {
  const all = pixi() as unknown as Classes;
  const own: Classes = {};
  for (const name of Object.keys(classes) as (keyof Classes)[]) own[name] = all[name];
  Object.assign(all, classes);
  try {
    return run();
  } finally {
    Object.assign(all, own);
  }
}

interface LightParts {
  note: Classes;
  link: Classes;
  linkWithArrow: Classes;
  destroy(): void;
}

// The light classes for one page. They take the calls with which Obsidian makes its own parts.
function lightParts(graph: Graph, small: boolean): LightParts {
  const { Container, Sprite, Text, Circle, Texture } = pixi();
  const pictures = drawPictures();
  const line = small ? pictures.line : Texture.WHITE;

  // Obsidian draws one circle, and on a phone or a tablet a wider one that nobody sees, for the finger. The last one is
  // where the dot can be touched.
  class Dot extends Sprite {
    constructor() {
      super(pictures.dot);
    }
    beginFill(): this {
      return this;
    }
    endFill(): this {
      return this;
    }
    drawCircle(x: number, y: number, radius: number): this {
      this.hitArea = new Circle(x, y, radius);
      return this;
    }
  }

  class Arrow extends Sprite {
    constructor() {
      super(pictures.arrow);
      this.anchor.set(1, 0.5);
    }
    beginFill(): this {
      return this;
    }
    endFill(): this {
      return this;
    }
    moveTo(): this {
      return this;
    }
    lineTo(): this {
      return this;
    }
  }

  // Obsidian has a container for a link and the line in it. Here the container is the line, and what Obsidian says to the
  // line goes there. The line is in the middle of its place, so its own x and y have no meaning.
  class LinkLine extends Sprite {
    constructor() {
      super(line);
      this.anchor.set(0, 0.5);
      this.eventMode = "none";
    }
    override addChild(child: LineHandle): unknown {
      child.belongTo(this);
      return child;
    }
  }

  // Obsidian sets the anchor and the pixels of its label. This one has its own rules for both.
  const NO_ANCHOR = { set: () => undefined };
  let frame = 0;
  const drawn = new Set<Label>(); // the labels with a canvas, the one that was not seen for the longest time first

  class Label extends Container {
    seen = -1;
    anchor = NO_ANCHOR;
    resolution = 2;
    private real: TextPart | undefined;
    constructor(
      private readonly words: string,
      private look: unknown,
    ) {
      super();
    }
    get style(): unknown {
      return this.look;
    }
    set style(look: unknown) {
      this.look = look;
      if (this.real) this.real.style = look;
    }
    // Pixi calls this in every frame in which the label is visible.
    override updateTransform(): void {
      if (this.seen !== frame) {
        this.seen = frame;
        drawn.delete(this);
        drawn.add(this);
        this.draw();
      }
      super.updateTransform();
    }
    // At scale 1 a label with the resolution 1 has one pixel for each of the screen. Shown clearly smaller than that, it
    // looks the same with the resolution 1 as with Obsidian's 2, which takes four times the memory.
    private draw(): void {
      const resolution = small && graph.scale * this.scale.x < 0.75 ? 1 : 2;
      if (!this.real) {
        const free = longUnseen();
        if (free) Object.assign(free, { text: this.words, style: this.look });
        this.real = free ?? new Text(this.words, this.look);
        this.real.eventMode = "none";
        this.real.anchor.set(0.5, 0);
        this.real.resolution = resolution;
        super.addChild(this.real);
      } else if (this.real.resolution < resolution) this.real.resolution = resolution;
    }
    // Gives its canvas away.
    give(): TextPart | undefined {
      drawn.delete(this);
      const { real } = this;
      this.real = undefined;
      if (real) this.removeChild(real);
      return real;
    }
    override destroy(): void {
      this.give()?.destroy();
      super.destroy();
    }
  }

  // The canvas of a label that is out of view, once there are more than enough. A canvas that is used again is cheaper
  // than a new one: the memory of an old canvas comes back late.
  const longUnseen = (): TextPart | undefined => {
    const [oldest] = drawn;
    return drawn.size > limit && oldest && oldest.seen < frame - 1 ? oldest.give() : undefined;
  };

  const limit = small ? LABELS.small : LABELS.large;
  graph.px!.renderer.on("postrender", () => {
    for (const label of drawn) {
      if (drawn.size <= limit || label.seen === frame) break;
      label.give()?.destroy();
    }
    frame++;
  });

  // While arrows are off, all links have the same arrow, which is not in the picture.
  const { hanger } = graph;
  const addChild = hanger!.addChild.bind(hanger);
  hanger!.addChild = (child) => (child === NO_ARROW ? child : addChild(child));

  const link: Classes = { Container: LinkLine, Sprite: LineHandle, Graphics: NoArrow };
  return {
    note: { Graphics: Dot, Text: Label },
    link,
    linkWithArrow: { ...link, Graphics: Arrow },
    destroy: () => {
      for (const picture of Object.values(pictures)) picture.destroy(true);
    },
  };
}

class LineHandle {
  private line: SpritePart | undefined;
  private readonly first = { alpha: 1, tint: 0xffffff }; // until it has its line
  eventMode = "none";
  x = 0;
  y = 0;
  belongTo(line: SpritePart): void {
    this.line = Object.assign(line, this.first);
  }
  private get at(): { alpha: number; tint: number } {
    return this.line ?? this.first;
  }
  get alpha(): number {
    return this.at.alpha;
  }
  set alpha(value: number) {
    this.at.alpha = value;
  }
  get tint(): number {
    return this.at.tint;
  }
  set tint(value: number) {
    this.at.tint = value;
  }
  get visible(): boolean {
    return this.line?.visible ?? false;
  }
  set visible(value: boolean) {
    if (this.line) this.line.visible = value;
  }
  set width(value: number) {
    if (this.line) this.line.width = value;
  }
  set height(value: number) {
    if (this.line) this.line.height = value;
  }
  destroy(): void {
    this.line = undefined;
  }
}

interface ArrowCalls {
  beginFill(): ArrowCalls;
  endFill(): ArrowCalls;
  moveTo(): ArrowCalls;
  lineTo(): ArrowCalls;
}
const NO_ARROW = {
  alpha: 0,
  tint: 0,
  visible: false,
  parent: null,
  scale: { x: 1, y: 1 },
  pivot: { set: () => undefined },
  beginFill: (): ArrowCalls => NO_ARROW,
  endFill: (): ArrowCalls => NO_ARROW,
  moveTo: (): ArrowCalls => NO_ARROW,
  lineTo: (): ArrowCalls => NO_ARROW,
  destroy: () => undefined,
};
// `new` gives the one arrow above.
function NoArrow(): ArrowCalls {
  return NO_ARROW;
}

// The white pictures of a dot, a line and an arrow. Each has an empty border, so that its edge is soft at every size:
// the graphics chip takes the version of the picture whose pixels are as large as those of the screen.
function drawPictures(): { dot: Picture; line: Picture; arrow: Picture } {
  const { Texture, BaseTexture, Rectangle, MIPMAP_MODES } = pixi();
  // `width` and `height` are what Obsidian's part measures, `border` is the empty part of the picture on each side.
  const picture = (pixels: number, width: number, height: number, border: { x: number; y: number }, draw: (pen: CanvasRenderingContext2D) => void): Picture => {
    const canvas = createEl("canvas");
    canvas.width = canvas.height = pixels;
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = "#fff";
    pen.beginPath();
    draw(pen);
    pen.fill();
    const x = (border.x / (pixels - 2 * border.x)) * width;
    const y = (border.y / (pixels - 2 * border.y)) * height;
    const all = new Rectangle(0, 0, pixels, pixels);
    return new Texture(new BaseTexture(canvas, { mipmap: MIPMAP_MODES.ON }), all, new Rectangle(0, 0, width, height), new Rectangle(-x, -y, width + 2 * x, height + 2 * y));
  };
  return {
    // Obsidian's circle has the radius 100.
    dot: picture(512, 200, 200, { x: 8, y: 8 }, (pen) => pen.arc(256, 256, 248, 0, 2 * Math.PI)),
    // A line is made as long as the link and as high as the line, so the picture itself measures 1.
    line: picture(64, 1, 1, { x: 0, y: 16 }, (pen) => pen.rect(0, 16, 64, 32)),
    // Obsidian's arrow: 4 long and 4 high, the tip on the right, a notch of 1 on the left.
    arrow: picture(128, 4, 4, { x: 8, y: 8 }, (pen) => {
      pen.moveTo(120, 64);
      pen.lineTo(8, 8);
      pen.lineTo(36, 64);
      pen.lineTo(8, 120);
    }),
  };
}
