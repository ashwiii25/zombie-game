/**
 * Minimalist hand-drawn ink SVG diagrams for the Quarantine Field Manual (GuideModal).
 * Zero external image dependencies — crisp monochrome charcoal & dried-crimson ink strokes.
 */

export type ThreatSketchId = 'drifter' | 'crawler' | 'stalker' | 'watcher';

const SKETCH_PATHS: Record<ThreatSketchId, string> = {
  // Hunched twitching upright silhouette with asymmetrical dropped shoulder
  drifter: `
    <g stroke="#221d19" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="44" cy="18" rx="6.5" ry="8" transform="rotate(-14 44 18)"/>
      <path d="M42 26 C37 32, 34 45, 36 62 M46 26 C53 33, 56 44, 52 60"/>
      <path d="M35 31 C26 39, 24 53, 21 67 M52 34 C59 42, 62 56, 65 65"/>
      <path d="M37 61 L33 88 L29 90 M49 60 L54 87 L59 89"/>
      <path d="M30 42 L56 40" stroke-dasharray="2 3" opacity="0.45"/>
    </g>
    <path d="M40 16 L43 17 M46 15 L48 16" stroke="#7c1f1a" stroke-width="1.3"/>
  `,

  // Low spider-like floor-hugging torso dragging forward on splayed limbs
  crawler: `
    <g stroke="#221d19" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="22" cy="58" rx="6.5" ry="5.5" transform="rotate(10 22 58)"/>
      <path d="M28 57 C41 51, 56 54, 68 62 C55 66, 40 65, 28 61"/>
      <path d="M33 55 L26 42 L15 74 M42 54 L46 39 L52 75"/>
      <path d="M59 60 L72 48 L80 73 M65 62 L77 65 L84 74"/>
      <path d="M12 76 L84 76" stroke-dasharray="3 3" opacity="0.42"/>
    </g>
    <path d="M18 57 L22 59" stroke="#7c1f1a" stroke-width="1.4"/>
  `,

  // Tall gaunt hunting silhouette recoiling from harsh cone of light
  stalker: `
    <g stroke="#221d19" stroke-width="1.45" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="52" cy="14" rx="5.5" ry="7.5" transform="rotate(8 52 14)"/>
      <path d="M51 22 C49 34, 48 48, 50 61 M53 22 C57 34, 57 48, 54 61"/>
      <path d="M48 27 L35 34 L39 20 M56 28 L66 44 L71 67"/>
      <path d="M49 61 L42 90 M54 61 L60 90"/>
    </g>
    <path d="M6 32 L38 22 M6 40 L39 27 M6 48 L37 33" stroke="#8a5a26" stroke-width="1.1" stroke-dasharray="2 2"/>
    <path d="M49 12 L55 15" stroke="#7c1f1a" stroke-width="1.4"/>
  `,

  // Heavily scratched-out static anomaly silhouette with redaction bars
  watcher: `
    <g stroke="#1b1815" stroke-width="1.2" fill="none" opacity="0.72">
      <path d="M45 11 C40 16, 41 25, 45 27 C49 25, 50 16, 45 11"/>
      <path d="M36 30 L54 30 L52 88 L38 88 Z" stroke-dasharray="2 2"/>
      <path d="M14 22 L76 22 M18 36 L74 36 M12 52 L78 52 M16 68 L74 68" stroke="#7c1f1a" stroke-width="0.9" opacity="0.65"/>
    </g>
    <rect x="24" y="14" width="42" height="9" fill="#181513"/>
    <rect x="18" y="42" width="54" height="10" fill="#181513"/>
    <rect x="28" y="69" width="36" height="8" fill="#181513"/>
  `,
};

export function createThreatSketchSvg(kind: ThreatSketchId): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 90 96');
  svg.setAttribute('class', 'df-threat-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = SKETCH_PATHS[kind];
  return svg;
}
