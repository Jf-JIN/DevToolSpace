/** Optional, bounded SVG artwork. Icons are displayed as images, never injected as HTML. */
export function pluginIconSvg(value: unknown): string | undefined {
  if (typeof value !== 'string' || new TextEncoder().encode(value).length > 64 * 1024) return;
  const svg = value.trim().replace(/^<\?xml\s[^?]*\?>\s*/i, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!/^<svg\b[^>]*(?:\/>|>[\s\S]*<\/svg\s*>)$/i.test(svg)) return;
  if (/<[!?]|<(?:[\w-]+:)?(?:script|foreignObject|iframe|object|embed|audio|video)\b|\bon\w+\s*=|@import/i.test(svg)) return;
  if ([...svg.matchAll(/\b(?:[\w-]+:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].some(m => !(m[1] ?? m[2] ?? m[3]).startsWith('#'))) return;
  if ([...svg.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)].some(m => !m[2].trim().startsWith('#'))) return;
  return svg;
}
