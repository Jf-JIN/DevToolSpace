import { useState } from 'react';
import { Icon } from '../components/Icon';
import { pluginIconSvg } from '../plugin-sdk/icon';

export function PluginIcon({ icon, size = 16, className = '' }: { icon?: string; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string>();
  const svg = pluginIconSvg(icon), src = svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '';
  return src && failed !== src
    ? <img className={`plugin-custom-icon ${className}`} src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} onError={() => setFailed(src)} />
    : <Icon name="plugin" size={size} className={className} />;
}
