/** Suppress the WebView's page menu in main and detached application windows. */
export function suppressDefaultContextMenu(target: Window) {
  const suppress = (event: Event) => event.preventDefault();
  target.addEventListener('contextmenu', suppress, { capture: true });
  return () => target.removeEventListener('contextmenu', suppress, { capture: true });
}
