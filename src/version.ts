import { version } from '../package.json';
export const release = version;
export const protocol = Number(release.split('.')[0]);
