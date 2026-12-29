import artwork from '../../public/DevToolSpace.svg?raw';

const source = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(artwork);
/** Use the supplied artwork unchanged; image rendering preserves its original colors. */
export function BrandIcon() {
  return <img className="brand-icon" src={source} alt="" aria-hidden="true" draggable={false} />;
}
