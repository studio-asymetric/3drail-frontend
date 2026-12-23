/**
 * The first view of the page: index.html holds a light drawing of Slovakia and its rails, placed
 * exactly where the map will draw them, so there is something to look at from the first moment.
 * The map stays see-through (html.booting) until it has its own rails, then takes over.
 */
export function isBooting(): boolean {
  return document.documentElement.classList.contains('booting');
}

export function endBoot(): void {
  if (!isBooting()) return;
  document.documentElement.classList.remove('booting');
  // the drawing fades out under the map (index.html), then goes
  window.setTimeout(() => document.getElementById('boot-sketch')?.remove(), 600);
}
