// The top of the page: the score in hand-cut digits, with a caliper as its slash. The caliper
// measures: its jaws stand as far apart as the bundle size they hold is wide, and the marks on its
// ruler are that size's own units. Everything is plain SVG text, so it needs no DOM.

/**
 * The cut letters, as rings of points in a box of 1 by 1. The second ring on is a hole.
 */
const GLYPHS: Record<string, string> = {
  "0": "0.09,0 1,0 0.95,0.94 0.84,1 0,1 0,0.12|0.38,0.22 0.64,0.18 0.6,0.77 0.36,0.82",
  "1": "0,0.2 0.4,0 0.8,0 0.77,0.75 1,0.73 1,1 0.04,1 0.02,0.77 0.32,0.75 0.34,0.33 0,0.45",
  "2": "0,0.07 0.28,0 0.92,0 1,0.12 1,0.47 0.5,0.76 1,0.71 1,1 0,1 0,0.68 0.64,0.36 0.62,0.24 0.36,0.27 0.34,0.4 0,0.42",
  "3": "0,0.02 0.96,0 1,0.1 0.97,0.42 0.82,0.5 1,0.57 1,0.9 0.88,1 0,1 0,0.68 0.34,0.65 0.37,0.77 0.64,0.74 0.62,0.61 0.28,0.63 0.29,0.39 0.62,0.38 0.64,0.24 0.34,0.27 0.32,0.36 0,0.38",
  "4": "0.44,0 0.86,0 0.84,0.58 1,0.58 1,0.84 0.84,0.84 0.84,1 0.48,1 0.48,0.84 0,0.86 0,0.58|0.5,0.28 0.49,0.6 0.3,0.6",
  "5": "0.04,0 1,0 0.96,0.27 0.4,0.26 0.39,0.38 0.9,0.38 1,0.48 1,0.88 0.86,1 0,1 0.02,0.72 0.6,0.73 0.62,0.62 0,0.62",
  "6": "0.1,0 1,0 0.97,0.26 0.38,0.26 0.38,0.38 0.92,0.38 1,0.48 1,0.9 0.86,1 0.08,1 0,0.9 0,0.12|0.37,0.6 0.63,0.58 0.61,0.76 0.39,0.78",
  "7": "0,0.02 1,0 1,0.26 0.72,1 0.3,1 0.6,0.29 0.36,0.29 0.34,0.42 0,0.42",
  "8": "0.1,0 0.9,0 1,0.1 1,0.42 0.92,0.5 1,0.58 1,0.9 0.88,1 0.08,1 0,0.9 0,0.58 0.08,0.5 0,0.42 0,0.12|0.37,0.21 0.64,0.19 0.62,0.37 0.39,0.38|0.38,0.62 0.63,0.6 0.62,0.79 0.37,0.8",
  "9": "0.12,0 0.92,0 1,0.1 1,0.88 0.88,1 0.02,1 0.03,0.74 0.62,0.74 0.62,0.62 0.1,0.62 0,0.52 0,0.12|0.38,0.22 0.62,0.2 0.61,0.4 0.38,0.41",
  ".": "0.06,0.7 0.96,0.72 1,1 0,1",
  k: "0,0 0.36,0 0.36,0.46 0.62,0.26 1,0.26 0.7,0.58 1,1 0.6,1 0.4,0.74 0.37,0.76 0.37,1 0,1",
  B: "0,0 0.86,0 0.98,0.1 0.98,0.42 0.88,0.5 1,0.58 1,0.9 0.88,1 0,1|0.37,0.21 0.62,0.2 0.61,0.38 0.37,0.38|0.37,0.61 0.64,0.6 0.63,0.79 0.37,0.8",
  M: "0,0 0.32,0 0.5,0.42 0.68,0 1,0 1,1 0.7,1 0.68,0.5 0.5,0.86 0.32,0.5 0.3,1 0,1",
};

type Point = [x: number, y: number];

const RINGS = new Map(
  Object.entries(GLYPHS).map(([char, rings]) => [
    char,
    rings
      .split("|")
      .map((ring) => ring.split(" ").map((point) => point.split(",").map(Number) as Point)),
  ])
);

/**
 * One cut letter as an SVG path, pushed into the shape between four corners.
 */
const glyph = (char: string, corners: [Point, Point, Point, Point], kind: string): string => {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const at = (u: number, v: number, axis: 0 | 1) =>
    (
      (1 - v) * ((1 - u) * topLeft[axis] + u * topRight[axis]) +
      v * ((1 - u) * bottomLeft[axis] + u * bottomRight[axis])
    ).toFixed(1);
  const d = (RINGS.get(char) ?? [])
    .map((ring) => `M${ring.map(([u, v]) => `${at(u, v, 0)} ${at(u, v, 1)}`).join("L")}Z`)
    .join("");
  return `<path class="cut ${kind}" fill-rule="evenodd" d="${d}"/>`;
};

/**
 * A number in cut digits, alone.
 */
export const digits = (value: number): string => {
  const chars = [...String(value)];
  return `<svg class="digits" viewBox="0 0 ${chars.length * 100} 120" aria-hidden="true">${chars
    .map((char, index) => {
      const left = index * 100 + 2;
      const right = left + 95;
      const odd = index % 2 === 1;
      return glyph(
        char,
        [
          [left, odd ? 4 : 0],
          [right, odd ? 0 : 5],
          [right, 118],
          [left, 120],
        ],
        "plain"
      );
    })
    .join("")}</svg>`;
};

/**
 * A size as text, and as a number in the unit of that text.
 */
export const sizeOf = (bytes: number): { text: string; value: number } =>
  bytes < 1000
    ? { text: `${bytes} B`, value: bytes }
    : bytes < 1e6
      ? { text: `${(bytes / 1e3).toFixed(2)} kB`, value: bytes / 1e3 }
      : { text: `${(bytes / 1e6).toFixed(2)} MB`, value: bytes / 1e6 };

/**
 * How wide a letter of the size is, in its own height.
 */
const widthOf = (char: string): number =>
  ({ ".": 0.3, " ": 0.26, "1": 0.72, k: 0.86, M: 1.15 })[char] ?? 0.88;

interface Shape {
  width: number;
  height: number;
  /**
   * How far the caliper is tilted, in degrees.
   */
  tilt: number;
  /**
   * The length of the caliper's jaws.
   */
  jaws: number;
  /**
   * The most of the width one number may take.
   */
  share: number;
}

const WIDE: Shape = { width: 1366, height: 440, tilt: 16, jaws: 250, share: 0.57 };
const TALL: Shape = { width: 1050, height: 860, tilt: 21, jaws: 400, share: 0.62 };

const draw = (score: [number, number], bytes: number | null, name: string, shape: Shape) => {
  const { width, height, share } = shape;
  const angle = (shape.tilt * Math.PI) / 180;
  const cos = Math.cos(angle);
  const size = bytes === null ? null : sizeOf(bytes);
  const chars = [...(size?.text ?? "")];

  // The caliper, in a frame that is tilted later. Lengths are in jaws until `unit` is known: the
  // two jaws, the opening between them and the slide have to fit the line, so a longer size makes
  // the whole tool smaller.
  const CAP = 0.46;
  const AIR = 0.13;
  const LEFT_JAW = 0.273;
  const SLIDE = 0.795;
  const open = size ? chars.reduce((sum, char) => sum + widthOf(char), 0) * CAP + AIR * 2 : 0;
  const room = (width * 0.96) / cos;
  const unit = Math.min(size ? shape.jaws : shape.jaws * 0.76, room / (LEFT_JAW + open + SLIDE));
  const gap = open * unit;
  const spare = room - (LEFT_JAW + SLIDE) * unit - gap;
  // `zero` is the inner edge of the fixed jaw. A shut caliper lies to the left, off the numbers.
  const zero = size
    ? (LEFT_JAW * unit - gap - SLIDE * unit) / 2 - Math.max(0, Math.min(unit * 0.34, spare / 2))
    : LEFT_JAW * unit - (width * 0.3) / cos;

  // The numbers are cut along two lines, above the ruler and under the size.
  const above = size ? 0.2 : 0.17;
  const below = size ? 1.01 : 0.5;
  const middle = ((above + below) / 2) * unit;
  const lineAt = (x: number, edge: number) =>
    height / 2 - (x - width / 2) * Math.tan(angle) + (edge * unit - middle) / cos;

  const number = (value: number, first: boolean): string => {
    const text = String(value);
    const tallest = (span: number) =>
      first ? lineAt(span, above) : height - lineAt(width - span, below);
    let span = Math.min(width * share, text.length * height * 0.72);
    while (tallest(span) < height * 0.27 && span > width * 0.3) span -= 4;
    const step = span / text.length;
    const space = width * 0.006;
    const cutAt = (x: number) => Math.max(0, Math.min(height, lineAt(x, first ? above : below)));
    return [...text]
      .map((char, index) => {
        const left = (first ? 0 : width - span) + index * step + space;
        const right = left + step - space * 2;
        const odd = index % 2 === 1;
        return first
          ? glyph(
              char,
              [
                [left, odd ? height * 0.015 : 0],
                [right, odd ? 0 : height * 0.02],
                [right, cutAt(right)],
                [left, cutAt(left)],
              ],
              "first"
            )
          : glyph(
              char,
              [
                [left, cutAt(left)],
                [right, cutAt(right)],
                [right, height],
                [left, height * 0.985],
              ],
              "of"
            );
      })
      .join("");
  };

  // The ruler ends inside the picture, at its right or its top edge.
  const top = 0.245 * unit;
  const beam = 0.17 * unit;
  const end =
    Math.min((width * 0.48) / cos, (height / 2 - 10 - (middle - top) * cos) / Math.sin(angle)) -
    unit * 0.16;
  const mark = (x: number, length: number) =>
    `<path d="M${x.toFixed(1)} ${top.toFixed(1)}v${(beam * length).toFixed(1)}"/>`;
  let ruler = "";
  if (size) {
    const step =
      [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((each) => size.value / each <= 7) ??
      1000;
    const half = ((gap / size.value) * step) / 2;
    for (let index = 0; index * half < end - zero - 4; index++) {
      const x = zero + index * half;
      const whole = index % 2 === 0;
      ruler += mark(x, whole ? 1 : 0.38);
      const free = x + unit * 0.13 < zero + gap || x > zero + gap + SLIDE * unit;
      if (whole && index && free && x < end - unit * 0.2)
        ruler += `<text x="${(x + unit * 0.025).toFixed(1)}" y="${(top + beam * 0.86).toFixed(1)}" font-size="${(unit * 0.085).toFixed(1)}">${Number(((index / 2) * step).toFixed(1))}</text>`;
    }
  } else for (let x = zero; x < end; x += unit * 0.07) ruler += mark(x, 0.4);

  let held = "";
  let x = zero + AIR * unit;
  for (const char of chars) {
    const w = widthOf(char) * CAP * unit;
    const [left, right] = [x + unit * 0.012, x + w - unit * 0.012];
    const [high, low] = [unit * 0.49, unit * (0.49 + CAP)];
    if (char !== " ")
      held += glyph(
        char,
        [
          [left, high],
          [right, high],
          [right, low],
          [left, low],
        ],
        "size"
      );
    x += w;
  }

  const jaw = (file: string, left: number, w: number) =>
    `<image href="./assets/${file}.png" x="${left.toFixed(1)}" y="0" width="${(w * unit).toFixed(1)}" height="${unit.toFixed(1)}" preserveAspectRatio="none"/>`;
  const start = zero - LEFT_JAW * unit * 0.3;
  return `<svg class="${name}" viewBox="0 0 ${width} ${height}">${number(score[0], true)}${number(score[1], false)}<g transform="translate(${width / 2} ${height / 2}) rotate(${-shape.tilt}) translate(0 ${(-middle).toFixed(1)})"><g class="beam" stroke-width="${(unit * 0.012).toFixed(1)}"><rect x="${start.toFixed(1)}" y="${top.toFixed(1)}" width="${(end - start).toFixed(1)}" height="${beam.toFixed(1)}"/><rect class="rod" x="${end.toFixed(1)}" y="${(top + beam * 0.38).toFixed(1)}" width="${(unit * 0.16).toFixed(1)}" height="${(beam * 0.2).toFixed(1)}"/>${ruler}</g>${held}${jaw("jaw-a", zero - LEFT_JAW * unit, LEFT_JAW)}${jaw("jaw-b", zero + gap, SLIDE)}</g></svg>`;
};

/**
 * The score `first` of `of`, cut around a caliper that holds the bundle size, or is shut without
 * one. For wide screens and the banner.
 */
export const wide = (first: number, of: number, bytes: number | null): string =>
  draw([first, of], bytes, "wide", WIDE);

/**
 * The same for narrow screens, taller.
 */
export const tall = (first: number, of: number, bytes: number | null): string =>
  draw([first, of], bytes, "tall", TALL);
