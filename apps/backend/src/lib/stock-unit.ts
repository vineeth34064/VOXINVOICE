export function normalizeStockUnit(unit: string): string {
  return unit.trim().toLowerCase()
    .replace(/^bags$/, 'bag').replace(/^(kgs?|kilograms?)$/, 'kg')
    .replace(/^(pieces?|pcs|nos|units?)$/, 'nos').replace(/^(lit(?:re|er)s?|ltrs?|l)$/, 'ltr')
    .replace(/^(bottles?|btls?)$/, 'btl').replace(/^(packs?|packets?|pcks?)$/, 'pck').replace(/^boxes$/, 'box');
}
