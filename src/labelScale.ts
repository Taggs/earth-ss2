// Pure label-sizing rules. No DOM, no THREE — unit-testable.
//
// Country and city labels rasterise text at different pixel sizes onto planes of
// the same world size, so a label's apparent text size is fontSize * meshScale.
// Comparing raw mesh scales is therefore meaningless.

export const COUNTRY_FONT_PX = 20;
export const CAPITAL_FONT_PX = 18;
export const CITY_FONT_PX = 15;

/** A city label may not exceed this fraction of its own country's label size. */
export const CITY_TEXT_RATIO = 0.7;

export function cityFontPx(isCapital: boolean): number {
  return isCapital ? CAPITAL_FONT_PX : CITY_FONT_PX;
}

/** Apparent on-screen text size of a label, before the shared zoom factor. */
export function apparentTextSize(fontPx: number, meshScale: number): number {
  return fontPx * meshScale;
}

/**
 * Cap a city's mesh scale so its text stays smaller than its country's.
 *
 * Without this, city-states invert: Singapore's country label uses the minimum
 * geoScale (0.25 -> apparent 5) while its capital would render at apparent 12.
 */
export function cappedCityScale(
  rawScale: number,
  isCapital: boolean,
  countryScale: number | undefined
): number {
  if (countryScale === undefined) return rawScale;
  const maxScale = (CITY_TEXT_RATIO * COUNTRY_FONT_PX * countryScale) / cityFontPx(isCapital);
  return Math.min(rawScale, maxScale);
}
