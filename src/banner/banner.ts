// The page's top as one picture, for places that can't show the page, such as a pull request
// comment. GitHub loads it through a proxy that allows no scripts, fonts or other files, so letters
// are outlines and the pictures are inside. A letter without an outline is left to the reader's own
// fonts.
import type { PageConfig } from "../options.js";
import { digits, wide } from "../page/showcase.js";
import { count, escape, plural, type Summary } from "../page/summary.js";
import type { Meta } from "../schema.js";
import { LOUD, TEXT } from "./outlines.js";

const WIDTH = 1430;
const HEIGHT = 548;
const EDGE = 32;

/**
 * The most failures named on a banner.
 */
const NAMED = 3;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * Text on one line without characters that XML forbids or that reorder what follows. The two that
 * join and separate letters (U+200C and U+200D) stay, Persian and many emoji need them.
 */
const clean = (text: string): string =>
  text
    .toWellFormed()
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF\uFFFE\uFFFF]/gu, "")
    .trim();

/**
 * How wide a letter without an outline is taken to be: wide for East Asian letters and emoji.
 */
const guess = (letter: string): number =>
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u.test(
    letter
  )
    ? 1000
    : 600;

interface Line {
  svg: string;
  width: number;
}

/**
 * One line of text with its baseline at 0, cut with "…" where it is wider than `room`.
 */
const line = (text: string, size: number, room = Number.POSITIVE_INFINITY, set = TEXT): Line => {
  const scale = size / 1000;
  const outline = (letter: string) => (Object.hasOwn(set, letter) ? set[letter] : undefined);
  const widthOf = (letter: string) => (outline(letter)?.[0] ?? guess(letter)) * scale;
  let letters = [...graphemes.segment(clean(text))].map(({ segment }) => segment);
  const total = (list: string[]) => list.reduce((sum, letter) => sum + widthOf(letter), 0);
  if (total(letters) > room) {
    const left = room - widthOf("…");
    let used = 0;
    letters = letters.slice(
      0,
      letters.findIndex((letter) => (used += widthOf(letter)) > left)
    );
    letters.push("…");
  }
  let svg = "";
  let x = 0;
  let run = "";
  let from = 0;
  // NOTE: Letters without an outline are drawn together, so scripts that join letters still do.
  // `textLength` holds them to the width they were given, whatever font the reader has.
  const flush = () => {
    if (run.trim())
      svg += `<text x="${from.toFixed(1)}" font-size="${size}" textLength="${(x - from).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${escape(run)}</text>`;
    run = "";
  };
  for (const letter of letters) {
    const drawn = outline(letter);
    if (drawn && !(run && letter === " ")) {
      flush();
      if (drawn[1])
        svg += `<path transform="translate(${x.toFixed(1)} 0) scale(${scale})" d="${drawn[1]}"/>`;
    } else {
      if (!run) from = x;
      run += letter;
    }
    x += widthOf(letter);
  }
  flush();
  return { svg, width: x };
};

const place = (part: Line, x: number, y: number): string =>
  `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">${part.svg}</g>`;

/**
 * Puts a drawing with a viewBox somewhere on the banner.
 */
const inset = (svg: string, x: number, y: number, width: number, height: number): string =>
  svg.replace("<svg ", `<svg x="${x}" y="${y}" width="${width}" height="${height}" `);

/**
 * Two texts on one line, at its left and its right end, smaller when they don't fit.
 */
const caption = (left: string, right: string): string => {
  const room = WIDTH - EDGE * 2;
  const full = line(left, 28).width + line(right, 28).width + 40;
  const size = Math.max(20, Math.min(28, (28 * room) / full));
  const end = line(right, size, room * 0.6);
  const start = line(left, size, room - end.width - 40);
  return place(start, EDGE, HEIGHT - 30) + place(end, WIDTH - EDGE - end.width, HEIGHT - 30);
};

const passing = (summary: Summary, config: PageConfig, commit: string): string => {
  const { score, size, tests, benchmarks } = summary;
  const facts = [
    ...(tests.total && score?.counts !== "tests" ? [`${plural(tests.passed, "test")} passed`] : []),
    ...(commit ? [commit] : []),
  ].join(", ");
  if (!score)
    return (
      place(line(config.title, 96, WIDTH - EDGE * 2), EDGE, 250) +
      caption(summary.sentence.slice(config.title.length + 2), facts)
    );
  const what =
    score.counts === "tests"
      ? `Tests passed in ${config.title}`
      : `Benchmarks ${config.subject ?? config.title} is first in`;
  const close =
    score.counts === "benchmarks" && benchmarks.close
      ? ` (${count(benchmarks.close)} too close to call)`
      : "";
  const said = (note: string) =>
    size === null ? `${what}${note}` : `${what}${note}, and its size, brotlied`;
  // NOTE: Left out where a long name would make the line too small. `summary` always has it.
  const fits = line(said(close), 24).width + line(facts, 24).width + 40 <= WIDTH - EDGE * 2;
  // NOTE: The ruler's numbers are the only text in the drawing.
  const top = wide(score.first, score.of, size).replace(
    /<text x="([\d.-]+)" y="([\d.-]+)" font-size="([\d.]+)">([\d.]+)<\/text>/g,
    (_, x, y, height, text) => place(line(text, Number(height)), Number(x), Number(y))
  );
  return inset(top, EDGE, 24, WIDTH - EDGE * 2, 440) + caption(said(fits ? close : ""), facts);
};

const failing = (summary: Summary, config: PageConfig, commit: string): string => {
  const { failures, broken, tests } = summary;
  const text = String(failures.length);
  const height = Math.min(300, (420 / text.length) * 1.2);
  const width = (height / 1.2) * text.length;
  const left = 520;
  const room = WIDTH - EDGE - left;
  const more = failures.length - NAMED;
  const shown = failures.slice(0, NAMED);
  return `${inset(digits(failures.length), EDGE, 32, width, height)}${place(
    line("to fix", 104, undefined, LOUD),
    EDGE,
    height + 130
  )}${shown
    .map((failure, index) => {
      const y = 40 + index * 136;
      return `<path d="M${left} ${y}h${room}" stroke="#fff" stroke-width="3"/>${place(line(failure.title, 40, room), left, y + 54)}${place(line(failure.where, 28, room), left, y + 96)}`;
    })
    .join(
      ""
    )}${more > 0 ? place(line(`and ${count(more)} more`, 28), left, 40 + NAMED * 136 + 12) : ""}${caption(
    `${config.title}: ${broken.join(", ")}`,
    [...(tests.total ? [`${plural(tests.passed, "test")} passed`] : []), commit]
      .filter(Boolean)
      .join(", ")
  )}`;
};

/**
 * The pictures of the page's top, as `data:` URLs.
 */
export interface Pictures {
  grain: string;
  fleck: string;
  "jaw-a": string;
  "jaw-b": string;
}

const tile = (id: string, size: number, href: string) =>
  `<pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"><image href="${href}" width="${size}" height="${size}"/></pattern>`;

/**
 * Draws the banner as an SVG file. It has the page's light colors, on a dark ground too.
 */
export const drawBanner = (
  summary: Summary,
  config: PageConfig,
  meta: Meta | null,
  pictures: Pictures
): string => {
  const red = summary.failures.length > 0;
  const commit = meta?.sha ? `commit ${meta.sha.slice(0, 7)}` : "";
  const body = (red ? failing : passing)(summary, config, commit).replace(
    /\.\/assets\/(jaw-[ab])\.png/g,
    (_, name: "jaw-a" | "jaw-b") => pictures[name]
  );
  // NOTE: The accent is any CSS color the project wrote, `escape` keeps it inside its attribute. Like
  // on the page, one too light for the paper is drawn darker.
  const accent = `fill="${escape(config.theme.accent)}" style="fill:oklch(from ${escape(config.theme.accent)} min(l, 0.6) c h)"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-labelledby="t" fill="${red ? "#fff" : "#141214"}" font-family="system-ui, sans-serif"><title id="t">${escape(clean(summary.sentence))}</title><defs>${
    red ? "" : tile("grain", 200, pictures.grain)
  }${tile("fleck", 320, pictures.fleck)}<mask id="flecks" maskUnits="userSpaceOnUse" x="-${WIDTH}" y="-${WIDTH}" width="${WIDTH * 3}" height="${WIDTH * 3}" style="mask-type:alpha"><rect x="-${WIDTH}" y="-${WIDTH}" width="${WIDTH * 3}" height="${WIDTH * 3}" fill="url(#fleck)"/></mask></defs><style>.cut{mask:url(#flecks)}.first{fill:#007a48}.beam{fill:#e4e2dc;stroke:#141214}.beam g{stroke:none;fill:#141214}.rod{fill:#141214}</style><rect width="${WIDTH}" height="${HEIGHT}" fill="${red ? "#a63c00" : "#e4e2dc"}"/>${
    red ? "" : `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#grain)"/>`
  }${body.replaceAll('class="cut size"', () => `class="cut size" ${accent}`)}</svg>\n`;
};
