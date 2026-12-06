/**
 * Hand-sculpted custom vector glyph contours (Path2D) for the DEAD FREQUENCY title emblem.
 * Zero browser fonts / zero ctx.fillText: every letter of DEAD and FREQUENCY is defined
 * from razor-cut architectural vector polygons with fractured horizontal static fissures
 * and subtle eroded serifs.
 */

export type Poly = ReadonlyArray<readonly [number, number]>;

export interface GlyphSpec {
  advance: number;
  /** Polygons filled with evenodd rule (outer contours + inner negative counters) */
  polys: readonly Poly[];
  /** Optional subtle horizontal static-fissure erase bands in normalized [y0, y1] */
  fissures?: ReadonlyArray<readonly [number, number, number]>; // [yNorm, heightNorm, xShiftNorm]
}

// Monumental architectural razor-cut glyphs for "D E A D" (normalized 0..1 height)
const HERO_GLYPHS: Record<string, GlyphSpec> = {
  D: {
    advance: 0.72,
    polys: [
      // Outer sculpted D with razor top/bottom left spurs and chiseled right chamfer
      [
        [-0.04, 0.0],
        [0.44, 0.0],
        [0.62, 0.14],
        [0.67, 0.34],
        [0.67, 0.66],
        [0.61, 0.86],
        [0.43, 1.0],
        [-0.04, 1.0],
        [-0.04, 0.965],
        [0.05, 0.955],
        [0.05, 0.042],
        [-0.04, 0.032],
      ],
      // Inner counter (evenodd)
      [
        [0.175, 0.088],
        [0.39, 0.088],
        [0.515, 0.195],
        [0.545, 0.36],
        [0.545, 0.64],
        [0.51, 0.805],
        [0.385, 0.912],
        [0.175, 0.912],
      ],
    ],
    fissures: [[0.38, 0.022, 0.028]],
  },
  E: {
    advance: 0.64,
    polys: [
      // Razor vertical spine + upper & lower eroded serif bars
      [
        [-0.035, 0.0],
        [0.57, 0.0],
        [0.59, 0.092],
        [0.54, 0.092],
        [0.515, 0.068],
        [0.17, 0.068],
        [0.17, 0.448],
        [0.465, 0.448],
        [0.485, 0.516],
        [0.17, 0.516],
        [0.17, 0.93],
        [0.53, 0.93],
        [0.555, 0.902],
        [0.60, 0.902],
        [0.585, 1.0],
        [-0.035, 1.0],
        [-0.035, 0.968],
        [0.045, 0.955],
        [0.045, 0.04],
        [-0.035, 0.03],
      ],
    ],
    fissures: [
      [0.24, 0.018, -0.022],
      [0.67, 0.024, 0.032],
    ],
  },
  A: {
    advance: 0.78,
    polys: [
      // Twin razor blades meeting at sharp fractured apex with subtle base spurs
      [
        [0.34, 0.0],
        [0.44, 0.0],
        [0.73, 0.955],
        [0.79, 0.968],
        [0.79, 1.0],
        [0.555, 1.0],
        [0.555, 0.968],
        [0.605, 0.955],
        [0.525, 0.69],
        [0.245, 0.69],
        [0.165, 0.955],
        [0.22, 0.968],
        [0.22, 1.0],
        [-0.015, 1.0],
        [-0.015, 0.968],
        [0.048, 0.955],
      ],
      // Inner triangular counter
      [
        [0.388, 0.165],
        [0.268, 0.618],
        [0.504, 0.618],
      ],
    ],
    fissures: [[0.56, 0.022, -0.03]],
  },
};

// Slender clinical stenciled sub-glyphs for "F R E Q U E N C Y" (normalized 0..1 height)
const SUB_GLYPHS: Record<string, GlyphSpec> = {
  F: {
    advance: 0.62,
    polys: [
      // Left stem
      [
        [0.0, 0.0],
        [0.13, 0.0],
        [0.13, 1.0],
        [0.0, 1.0],
      ],
      // Stenciled top bar (gapped from stem)
      [
        [0.19, 0.0],
        [0.58, 0.0],
        [0.58, 0.105],
        [0.19, 0.105],
      ],
      // Stenciled mid bar
      [
        [0.19, 0.44],
        [0.48, 0.44],
        [0.48, 0.54],
        [0.19, 0.54],
      ],
    ],
  },
  R: {
    advance: 0.68,
    polys: [
      // Left stem
      [
        [0.0, 0.0],
        [0.13, 0.0],
        [0.13, 1.0],
        [0.0, 1.0],
      ],
      // Upper stenciled bowl
      [
        [0.19, 0.0],
        [0.46, 0.0],
        [0.60, 0.12],
        [0.60, 0.42],
        [0.46, 0.53],
        [0.19, 0.53],
        [0.19, 0.43],
        [0.42, 0.43],
        [0.48, 0.36],
        [0.48, 0.18],
        [0.42, 0.105],
        [0.19, 0.105],
      ],
      // Diagonal leg
      [
        [0.33, 0.53],
        [0.46, 0.53],
        [0.63, 1.0],
        [0.495, 1.0],
      ],
    ],
  },
  E: {
    advance: 0.62,
    polys: [
      [
        [0.0, 0.0],
        [0.13, 0.0],
        [0.13, 1.0],
        [0.0, 1.0],
      ],
      [
        [0.19, 0.0],
        [0.58, 0.0],
        [0.58, 0.105],
        [0.19, 0.105],
      ],
      [
        [0.19, 0.445],
        [0.48, 0.445],
        [0.48, 0.545],
        [0.19, 0.545],
      ],
      [
        [0.19, 0.895],
        [0.58, 0.895],
        [0.58, 1.0],
        [0.19, 1.0],
      ],
    ],
  },
  Q: {
    advance: 0.72,
    polys: [
      // Left stencil arc
      [
        [0.14, 0.0],
        [0.30, 0.0],
        [0.30, 0.105],
        [0.18, 0.105],
        [0.125, 0.21],
        [0.125, 0.79],
        [0.18, 0.895],
        [0.30, 0.895],
        [0.30, 1.0],
        [0.14, 1.0],
        [0.0, 0.84],
        [0.0, 0.16],
      ],
      // Right stencil arc
      [
        [0.37, 0.0],
        [0.53, 0.0],
        [0.67, 0.16],
        [0.67, 0.84],
        [0.53, 1.0],
        [0.37, 1.0],
        [0.37, 0.895],
        [0.49, 0.895],
        [0.545, 0.79],
        [0.545, 0.21],
        [0.49, 0.105],
        [0.37, 0.105],
      ],
      // Diagonal tail slash
      [
        [0.43, 0.76],
        [0.54, 0.76],
        [0.68, 1.07],
        [0.57, 1.07],
      ],
    ],
  },
  U: {
    advance: 0.68,
    polys: [
      [
        [0.0, 0.0],
        [0.13, 0.0],
        [0.13, 0.82],
        [0.20, 0.895],
        [0.44, 0.895],
        [0.51, 0.82],
        [0.51, 0.0],
        [0.64, 0.0],
        [0.64, 0.86],
        [0.50, 1.0],
        [0.14, 1.0],
        [0.0, 0.86],
      ],
    ],
  },
  N: {
    advance: 0.7,
    polys: [
      [
        [0.0, 0.0],
        [0.125, 0.0],
        [0.125, 1.0],
        [0.0, 1.0],
      ],
      [
        [0.15, 0.0],
        [0.26, 0.0],
        [0.51, 0.82],
        [0.51, 1.0],
        [0.40, 1.0],
        [0.15, 0.18],
      ],
      [
        [0.535, 0.0],
        [0.66, 0.0],
        [0.66, 1.0],
        [0.535, 1.0],
      ],
    ],
  },
  C: {
    advance: 0.64,
    polys: [
      [
        [0.15, 0.0],
        [0.58, 0.0],
        [0.58, 0.105],
        [0.20, 0.105],
        [0.13, 0.21],
        [0.13, 0.79],
        [0.20, 0.895],
        [0.58, 0.895],
        [0.58, 1.0],
        [0.15, 1.0],
        [0.0, 0.84],
        [0.0, 0.16],
      ],
    ],
  },
  Y: {
    advance: 0.66,
    polys: [
      [
        [0.0, 0.0],
        [0.14, 0.0],
        [0.33, 0.45],
        [0.52, 0.0],
        [0.66, 0.0],
        [0.395, 0.56],
        [0.395, 1.0],
        [0.265, 1.0],
        [0.265, 0.56],
      ],
    ],
  },
};

export interface BuiltWordPaths {
  path: Path2D;
  totalWidth: number;
  fissures: Array<{ x: number; y: number; w: number; h: number; dx: number }>;
}

function appendPoly(target: Path2D, poly: Poly, ox: number, oy: number, scale: number): void {
  if (poly.length === 0) return;
  target.moveTo(ox + poly[0][0] * scale, oy + poly[0][1] * scale);
  for (let i = 1; i < poly.length; i++) {
    target.lineTo(ox + poly[i][0] * scale, oy + poly[i][1] * scale);
  }
  target.closePath();
}

function measureWord(word: string, dict: Record<string, GlyphSpec>, height: number, tracking: number): number {
  let w = 0;
  for (let i = 0; i < word.length; i++) {
    const g = dict[word[i]];
    if (!g) continue;
    w += g.advance * height;
    if (i < word.length - 1) w += tracking;
  }
  return w;
}

export function buildHeroDeadPath(centerX: number, topY: number, height: number, tracking: number): BuiltWordPaths {
  const word = 'DEAD';
  const totalWidth = measureWord(word, HERO_GLYPHS, height, tracking);
  let cursorX = centerX - totalWidth * 0.5;
  const path = new Path2D();
  const fissures: BuiltWordPaths['fissures'] = [];

  for (let i = 0; i < word.length; i++) {
    const g = HERO_GLYPHS[word[i]];
    if (!g) continue;
    for (let p = 0; p < g.polys.length; p++) {
      appendPoly(path, g.polys[p], cursorX, topY, height);
    }
    if (g.fissures) {
      for (const [yn, hn, dxn] of g.fissures) {
        fissures.push({
          x: cursorX - height * 0.08,
          y: topY + yn * height,
          w: g.advance * height + height * 0.16,
          h: Math.max(1.5, hn * height),
          dx: dxn * height,
        });
      }
    }
    cursorX += g.advance * height + tracking;
  }

  return { path, totalWidth, fissures };
}

export function buildSubFrequencyPath(centerX: number, topY: number, height: number, tracking: number): BuiltWordPaths {
  const word = 'FREQUENCY';
  const totalWidth = measureWord(word, SUB_GLYPHS, height, tracking);
  let cursorX = centerX - totalWidth * 0.5;
  const path = new Path2D();

  for (let i = 0; i < word.length; i++) {
    const g = SUB_GLYPHS[word[i]];
    if (!g) continue;
    for (let p = 0; p < g.polys.length; p++) {
      appendPoly(path, g.polys[p], cursorX, topY, height);
    }
    cursorX += g.advance * height + tracking;
  }

  return { path, totalWidth, fissures: [] };
}
