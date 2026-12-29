import { cloneElement, isValidElement, useId, useMemo, type ReactElement, type SVGProps } from 'react';
import settingsSvg from '../assets/icons/settings.svg?raw';
import { svgElement, normalizeSvg } from './svg-icon';

const paths = {
    grip: 'M8 5h.01 M16 5h.01 M8 12h.01 M16 12h.01 M8 19h.01 M16 19h.01',
    star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
    collapse: 'M4 3v18 M16 6l-6 6 6 6',
    expand: 'M4 3v18 M10 6l6 6-6 6',
    edit: 'm15 4 5 5 M4 15 15 4a3 3 0 0 1 5 5L9 20H4z',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    eyeoff: 'm3 3 18 18 M10 5h2c6 0 10 7 10 7a24 24 0 0 1-4 4 M6 6a24 24 0 0 0-4 6s4 7 10 7c2 0 4-1 5-2 M9 9a4 4 0 0 0 6 6',
    palette: 'M21 12a9 9 0 1 0-9 9h2a2 2 0 0 0 0-4 2 2 0 0 1 0-4h5a2 2 0 0 0 2-1 M7 9h.1 M11 6h.1 M16 8h.1',
    plugin: 'M8 3v4 M16 3v4 M5 7h14v5a7 7 0 0 1-14 0z M12 19v3',
    projects: 'M3 5h7l2 2h9v12H3z M3 9h18',
    server: 'M4 3h16v7H4z M4 14h16v7H4z M7 6.5h.01 M7 17.5h.01 M11 6.5h6 M11 17.5h6',
    play: 'm8 4 13 8-13 8z',
    history: 'M3 11a9 9 0 1 1 2.6 7 M3 4v7h7 M12 7v5l3 2',
    template: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    settings: settingsSvg,
    plus: 'M12 5v14 M5 12h14',
    search: 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15 M16 16l5 5',
    chevron: 'm9 5 7 7-7 7',
    check: 'm5 12 4 4L19 6',
    close: 'm6 6 12 12 M18 6 6 18',
    code: 'm8 6-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
    upload: 'M12 16V3 M7 8l5-5 5 5 M4 15v6h16v-6',
    download: 'M12 3v13 M7 11l5 5 5-5 M4 17v4h16v-4',
    up: 'm6 14 6-6 6 6',
    down: 'm6 10 6 6 6-6',
    import: 'M12 3v13 M7 11l5 5 5-5 M4 17v4h16v-4',
    export: 'M12 16V3 M7 8l5-5 5 5 M4 15v6h16v-6',
    sequence: 'M4 5h16v4H4z M4 15h16v4H4z M12 9v6 M9 12l3 3 3-3',
    parallel: 'M12 3v4 M5 11V7h14v4 M3 11h4v6H3z M10 11h4v6h-4z M17 11h4v6h-4z M5 17v4h14v-4 M12 21v2',
    race: 'M12 3v4 M5 11V7h14v4 M3 11h4v6H3z M10 11h4v6h-4z M17 11h4v6h-4z M5 17v4h7 M12 17v6 M19 19v.1 M19 22v.1 M9 20l3 3 3-3',
    merge: 'M4 3v4l8 7 8-7V3 M12 3v19 M8 18l4 4 4-4 M5 14h14',
    copy: 'M8 8h13v13H8z M16 8V3H3v13h5',
    trash: 'M3 6h18 M6 6l1 15h10l1-15 M9 6V3h6v3 M10 10v7 M14 10v7',
    save: 'M4 3h13l4 4v14H3V3z M7 3v6h10V3 M7 21v-8h10v8',
    terminal: 'm4 6 6 6-6 6 M12 18h8',
    arrow: 'M4 12h16 M14 6l6 6-6 6',
    folder: 'M3 5h7l2 3h9v12H3z',
    warning: 'm12 3 10 18H2z M12 9v5 M12 17v.1',
    link: 'M9 15l6-6 M8 16l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0 M16 8l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v6 M12 7v.1',
    refresh: 'M20 7a9 9 0 0 0-15-2L2 8 M2 3v5h5 M4 17a9 9 0 0 0 15 2l3-3 M22 21v-5h-5',
    stop: 'M5 5h14v14H5z',
    file: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6',
    lock: 'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3',
    external: 'M14 3h7v7 M21 3l-11 11 M10 3H3v18h18v-7',
    more: 'M5 12h.1 M12 12h.1 M19 12h.1',
    spark: 'm12 3 3 6 6 3-6 3-3 6-3-6-6-3 6-3z',
} as const;
export type IconName = keyof typeof paths;

export type IconSource = string | ReactElement<SVGProps<SVGSVGElement>>;
export type IconProps = Omit<SVGProps<SVGSVGElement>, 'name' | 'children' | 'ref'> & {
    size?: number;
} & ({ name: IconName; svg?: never } | { name?: never; svg: IconSource });

/** A path, a complete SVG element, or an SVG file imported with ?raw. */
export function Icon({name, svg, size = 18, className = '', style, ...props}: IconProps) {
    const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const source = svg ?? paths[name!];
    const icon = useMemo(() => {
        if (typeof source === 'string' && !source.trimStart().startsWith('<')) {
            return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={source} /></svg>;
        }
        const element = typeof source === 'string' ? svgElement(source) : source;
        return normalizeSvg(element, 'icon-' + id + '-');
    }, [source, id]);
    if (!isValidElement<SVGProps<SVGSVGElement>>(icon)) return null;
    return cloneElement(icon, {
        'aria-hidden': props['aria-label'] ? undefined : true,
        role: props['aria-label'] ? 'img' : undefined,
        ...props,
        width: size, height: size,
        className: ['icon', icon.props.className, className].filter(Boolean).join(' '),
        style: { ...icon.props.style, width: size, height: size, ...style },
    });
}
