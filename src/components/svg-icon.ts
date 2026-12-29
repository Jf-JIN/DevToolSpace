import { Children, cloneElement, createElement, isValidElement, type CSSProperties, type ReactElement, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode; style?: CSSProperties; changeable?: string };
const attributeName = (name: string) => name.startsWith('aria-') || name.startsWith('data-') ? name : name === 'class' ? 'className' : name.replace(/[-:]([a-z])/g, (_, letter: string) => letter.toUpperCase());
const elements = new Set('svg g defs path circle ellipse rect line polyline polygon title desc use symbol clipPath mask linearGradient radialGradient stop pattern marker filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence text tspan textPath'.split(' '));
const externalUrl = (value: string) => Array.from(value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)).some(match => !match[2].trim().startsWith('#'));

function parseStyle(text: string): CSSProperties {
    const style: Record<string, string> = {};
    for (const declaration of text.split(';')) {
        const colon = declaration.indexOf(':');
        if (colon < 0) continue;
        const key = declaration.slice(0, colon).trim(), value = declaration.slice(colon + 1).trim();
        if (key && value && !externalUrl(value)) style[key.startsWith('--') ? key : attributeName(key)] = value;
    }
    return style as CSSProperties;
}

/** Convert editor-exported XML to React props, without inserting executable HTML. */
export function svgElement(source: string): ReactElement<Props> {
    const xml = new window.DOMParser().parseFromString(source, 'image/svg+xml');
    if (xml.querySelector('parsererror') || xml.documentElement.localName !== 'svg') throw new Error('图标必须是格式正确的完整 SVG');
    function convert(node: Element): ReactElement<Props> | null {
        if (!elements.has(node.localName)) return null;
        const props: Props = {};
        for (const attribute of Array.from(node.attributes)) {
            const { name, value } = attribute;
            if (/^on/i.test(name) || name.startsWith('xmlns:')) continue;
            if ((name === 'href' || name === 'xlink:href') && !value.startsWith('#')) continue;
            if (name !== 'style' && externalUrl(value)) continue;
            props[attributeName(name)] = name === 'style' ? parseStyle(value) : value;
        }
        return createElement(node.localName, props, ...Array.from(node.childNodes).map(child => child.nodeType === 1 ? convert(child as Element) : child.nodeType === 3 ? child.textContent : null));
    }
    return convert(xml.documentElement)!;
}

/** Keep artwork coordinates and colors; isolate defs IDs for repeated instances. */
export function normalizeSvg(element: ReactElement, prefix: string): ReactElement<Props> {
    const ids = new Map<string, string>();
    function collect(node: ReactNode) {
        if (!isValidElement<Props>(node)) return;
        if (typeof node.props.id === 'string') ids.set(node.props.id, prefix + node.props.id);
        Children.forEach(node.props.children, collect);
    }
    collect(element);
    function reference(value: string) { return value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (original, _quote: string, id: string) => ids.has(id) ? `url(#${ids.get(id)})` : original); }
    function visit(node: ReactNode): ReactNode {
        if (!isValidElement<Props>(node)) return node;
        const props: Props = { ...node.props };
        if (typeof props.id === 'string') props.id = ids.get(props.id) ?? props.id;
        for (const key of ['href', 'xlinkHref']) { const value = props[key]; if (typeof value === 'string' && value.startsWith('#') && ids.has(value.slice(1))) props[key] = '#' + ids.get(value.slice(1)); }
        for (const [key, value] of Object.entries(props)) if (typeof value === 'string' && key !== 'id') props[key] = reference(value);
        const style = typeof props.style === 'string' ? parseStyle(props.style) : { ...props.style };
        for (const [key, value] of Object.entries(style)) if (typeof value === 'string') (style as Record<string, unknown>)[key] = reference(value);
        if (props.changeable?.includes('s')) { props.stroke = 'currentColor'; style.stroke = 'currentColor'; }
        if (props.changeable?.includes('f')) { props.fill = 'currentColor'; style.fill = 'currentColor'; }
        props.style = style; delete props.changeable;
        return cloneElement(node, props, Children.map(props.children, visit));
    }
    const result = visit(element) as ReactElement<Props>;
    if (!result.props.viewBox) {
        const dimension = (value: unknown) => typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.\d+)?(?:px)?$/.test(value) ? parseFloat(value) : 24;
        return cloneElement(result, { viewBox: `0 0 ${dimension(result.props.width)} ${dimension(result.props.height)}` });
    }
    return result;
}
