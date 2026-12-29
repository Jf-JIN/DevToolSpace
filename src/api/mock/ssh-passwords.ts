import type { SshConfig } from '../../types/index';
const passwords = new Map<string,string>();
const key = (config: SshConfig) => JSON.stringify([config.config_id,config.host,config.port,config.username]);
export const hasPassword = (config: SshConfig) => passwords.has(key(config));
export function setPassword(config: SshConfig, password: string) { if (password) passwords.set(key(config),password); else passwords.delete(key(config)); }
