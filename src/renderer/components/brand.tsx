/**
 * MERQO ribbon-M mark — Variant 3 "Ascending Ribbon" (owner-selected
 * v0.3.0): segmented emerald/teal-to-gold ribbon strokes embedded
 * verbatim from ~/workspace/merqo-logos/ribbon/v3-mark.svg.
 *
 * This component is the ONLY place the mark geometry lives in the
 * renderer; updating V3_STROKES here updates sidebar footer, auth
 * lockup, About and loading at once.
 */
/** Segmented ribbon strokes embedded verbatim from
 *  ~/workspace/merqo-logos/ribbon/v3-mark.svg (Variant 3, owner-selected). */
const V3_STROKES: [string, string, number][] = [
  ['M 96.0 398.0 L 96.8 394.3 L 97.6 389.8 L 98.6 384.5', 'rgb(171, 236, 224)', 22.3],
  ['M 98.6 384.5 L 99.6 378.7 L 100.7 372.4 L 101.8 365.6 L 103.1 358.4', 'rgb(156, 229, 216)', 31.3],
  ['M 103.1 358.4 L 104.5 351.0 L 106.0 343.4 L 107.6 335.7', 'rgb(141, 222, 208)', 40.4],
  ['M 107.6 335.7 L 109.3 327.9 L 111.2 320.3 L 113.2 312.8 L 115.3 305.5', 'rgb(126, 214, 199)', 49.7],
  ['M 115.3 305.5 L 117.6 298.5 L 120.0 292.0 L 122.6 285.6 L 125.5 279.0', 'rgb(111, 207, 191)', 66.1],
  ['M 125.5 279.0 L 128.5 272.3 L 131.8 265.5 L 135.1 258.6', 'rgb(96, 200, 183)', 66.5],
  ['M 135.1 258.6 L 138.7 251.8 L 142.3 245.1 L 146.0 238.5 L 149.8 232.1', 'rgb(81, 192, 175)', 67.0],
  ['M 149.8 232.1 L 153.6 225.8 L 157.4 219.9 L 161.2 214.3 L 165.0 209.0', 'rgb(66, 185, 167)', 67.4],
  ['M 165.0 209.0 L 168.8 204.2 L 172.4 199.8 L 176.0 196.0', 'rgb(51, 177, 158)', 67.8],
  ['M 176.0 196.0 L 179.5 192.5 L 183.2 189.0 L 186.8 185.6 L 190.5 182.5', 'rgb(36, 170, 150)', 68.2],
  ['M 190.5 182.5 L 194.2 179.5 L 198.0 176.9 L 201.7 174.5 L 205.4 172.6', 'rgb(21, 163, 142)', 68.6],
  ['M 205.4 172.6 L 209.0 171.2 L 212.6 170.2 L 216.1 169.8', 'rgb(14, 155, 134)', 68.9],
  ['M 216.1 169.8 L 219.5 170.0 L 222.9 170.9 L 226.1 172.4 L 229.1 174.8', 'rgb(13, 148, 127)', 69.2],
  ['M 229.1 174.8 L 232.0 178.0 L 234.7 182.6 L 237.2 189.1', 'rgb(12, 141, 120)', 69.5],
  ['M 237.2 189.1 L 239.4 197.1 L 241.5 206.4 L 243.5 216.7 L 245.4 227.7', 'rgb(11, 134, 113)', 69.8],
  ['M 245.4 227.7 L 247.2 239.0 L 249.0 250.5 L 250.8 261.8 L 252.6 272.6', 'rgb(10, 127, 106)', 70.0],
  ['M 252.6 272.6 L 254.5 282.7 L 256.5 291.8 L 258.6 299.6', 'rgb(9, 120, 99)', 70.2],
  ['M 258.6 299.6 L 260.8 305.7 L 263.3 309.9 L 266.0 312.0 L 268.9 311.9', 'rgb(8, 112, 92)', 70.4],
  ['M 268.9 311.9 L 271.9 310.1 L 275.0 306.7 L 278.3 301.9 L 281.6 295.9', 'rgb(7, 105, 85)', 70.5],
  ['M 281.6 295.9 L 285.0 288.9 L 288.5 281.2 L 292.1 272.8', 'rgb(6, 98, 78)', 70.6],
  ['M 292.1 272.8 L 295.8 263.9 L 299.4 254.8 L 303.2 245.7 L 306.9 236.7', 'rgb(5, 91, 71)', 70.7],
  ['M 306.9 236.7 L 310.7 228.1 L 314.5 219.9 L 318.2 212.5 L 322.0 206.0', 'rgb(4, 84, 64)', 70.7],
  ['M 322.0 206.0 L 325.8 199.9 L 329.8 193.5 L 333.8 187.0', 'rgb(11, 81, 58)', 70.7],
  ['M 333.8 187.0 L 338.0 180.4 L 342.1 173.8 L 346.4 167.2 L 350.6 160.7', 'rgb(25, 84, 55)', 70.7],
  ['M 350.6 160.7 L 354.9 154.5 L 359.1 148.5 L 363.3 142.9', 'rgb(39, 87, 51)', 70.6],
  ['M 363.3 142.9 L 367.4 137.6 L 371.4 132.9 L 375.2 128.7 L 379.0 125.1', 'rgb(52, 90, 48)', 70.5],
  ['M 379.0 125.1 L 382.6 122.2 L 386.0 120.0 L 389.3 118.5 L 392.7 117.4', 'rgb(66, 93, 44)', 70.4],
  ['M 392.7 117.4 L 396.0 116.7 L 399.4 116.5 L 402.6 116.8', 'rgb(80, 96, 41)', 70.2],
  ['M 402.6 116.8 L 405.8 117.5 L 408.9 118.6 L 411.9 120.2 L 414.7 122.3', 'rgb(94, 99, 37)', 70.0],
  ['M 414.7 122.3 L 417.3 124.9 L 419.7 127.9 L 422.0 131.3 L 423.9 135.3', 'rgb(108, 102, 34)', 69.8],
  ['M 423.9 135.3 L 425.6 139.7 L 427.0 144.6 L 428.0 150.0', 'rgb(122, 105, 30)', 69.5],
  ['M 428.0 150.0 L 428.6 156.4 L 428.6 164.3 L 428.1 173.4 L 427.2 183.5', 'rgb(136, 108, 27)', 69.2],
  ['M 427.2 183.5 L 426.0 194.3 L 424.6 205.7 L 423.0 217.4 L 421.2 229.2', 'rgb(144, 114, 28)', 68.9],
  ['M 421.2 229.2 L 419.5 240.9 L 417.9 252.2 L 416.4 263.0', 'rgb(151, 120, 31)', 68.6],
  ['M 416.4 263.0 L 415.2 272.9 L 414.2 281.8 L 413.6 289.4 L 413.5 295.6', 'rgb(158, 126, 34)', 68.2],
  ['M 413.5 295.6 L 414.0 300.0 L 415.0 302.8 L 416.3 304.4', 'rgb(166, 133, 37)', 67.8],
  ['M 416.3 304.4 L 418.0 304.9 L 419.9 304.4 L 422.2 302.9 L 424.6 300.8', 'rgb(173, 139, 40)', 67.4],
  ['M 424.6 300.8 L 427.2 297.9 L 430.0 294.5 L 432.9 290.7 L 435.8 286.6', 'rgb(180, 145, 43)', 67.0],
  ['M 435.8 286.6 L 438.7 282.3 L 441.6 277.9 L 444.4 273.5', 'rgb(187, 151, 46)', 66.5],
  ['M 444.4 273.5 L 447.1 269.4 L 449.6 265.5 L 452.0 262.0 L 454.3 258.5', 'rgb(194, 157, 49)', 66.1],
  ['M 454.3 258.5 L 456.7 254.6 L 459.1 250.4 L 461.6 245.9 L 464.1 241.2', 'rgb(202, 163, 52)', 49.7],
  ['M 464.1 241.2 L 466.5 236.4 L 469.0 231.5 L 471.4 226.6', 'rgb(209, 170, 55)', 40.4],
  ['M 471.4 226.6 L 473.7 221.8 L 475.9 217.1 L 478.0 212.7 L 480.0 208.5', 'rgb(216, 176, 58)', 31.3],
  ['M 480.0 208.5 L 481.8 204.7 L 483.4 201.3 L 484.8 198.4 L 486.0 196.0', 'rgb(223, 182, 61)', 22.3],
];

export function MerqoMark({ size, className, tile = true }: {
  size?: number; className?: string; tile?: boolean;
}) {
  const box = size ? { width: size, height: size } : undefined;
  return (
    <span className={`merqo-mark${tile ? ' has-tile' : ''}${className ? ` ${className}` : ''}`}
      style={box} aria-hidden="true">
      <svg viewBox="0 0 512 512" role="img" aria-label="Merqo ES — MERQO E-COMMERCE SUITE">
        {/* Optical centring: geometry centreline spans x96..486 (centre
            ~291 vs canvas 256), so shift left 35 to sit over 'Merqo ES'. */}
        <g transform="translate(-36 8)">
          {V3_STROKES.map(([d, stroke, w], i) => (
            <path key={i} d={d} fill="none" stroke={stroke} strokeWidth={w}
              strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </g>
      </svg>
    </span>
  );
}

/** Mark + 'Merqo ES' + 'MERQO E-COMMERCE SUITE' lockup. */
export function MerqoLockup({ size = 44, dark = false, sub }: {
  size?: number; dark?: boolean; sub?: string;
}) {
  return (
    <span className={`merqo-lockup${dark ? ' on-dark' : ''}`}>
      <MerqoMark size={size} />
      <span className="merqo-lockup-text">
        <b>Merqo ES</b>
        <span>{sub ?? 'MERQO E-COMMERCE SUITE'}</span>
      </span>
    </span>
  );
}

export const businessInitials = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const picks = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picks.map((w) => Array.from(w)[0]?.toUpperCase() ?? '').join('') || 'M';
}; // first+last word: Nokshi Online Shop -> NS

/**
 * Business logo tile: uploaded logo fitted with object-fit:contain on a
 * clean rounded tile (never distorted, never cropped), or a crisp
 * initial tile when no logo is set. `size` is the tile edge in px.
 */
export function BusinessLogo({ logo, name, size = 44, className }: {
  logo?: string | null; name: string; size?: number; className?: string;
}) {
  if (logo) return (
    <span className={`biz-logo has-logo${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }} aria-hidden="true">
      <img src={logo} alt="" className="biz-logo-img" draggable={false} />
    </span>);
  return (
    <span className={`biz-logo biz-initial${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.38)) }}
      aria-hidden="true">{businessInitials(name)}</span>);
}
