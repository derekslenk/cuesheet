import path from 'path';

/** True when `meta` is the entry script. tsx leaves import.meta.main undefined, so fall back to comparing with argv[1]. */
export const isMain = (meta: ImportMeta): boolean =>
  meta.main ?? (process.argv[1] !== undefined && meta.filename === path.resolve(process.argv[1]));
