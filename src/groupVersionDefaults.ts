import path from 'path';
import { UNSET_META } from './constants.js';
import { parse } from './songParser.js';
import { print } from './songPrinter.js';

/**
 * Default `version` metadata filled automatically when a song lives in a
 * group-specific folder under `verified/` and leaves `version` unset (`*`).
 * Keeps group variants distinct when flattened into a single ProPresenter
 * library without requiring manual typing on every song.
 */
export const GROUP_FOLDER_DEFAULT_VERSION: Readonly<Record<string, string>> = {
  cor_barbatesc: 'Corul bărbătesc al BES',
  cor_mixt: 'Corul mixt al BES',
  fanfara: 'fanfara BES',
  grupe_scoala_duminicala: 'Școala duminicală',
};

export const getDefaultVersionForFilePath = (
  filePath: string,
  verifiedDir: string,
): string | undefined => {
  const relativePath = path.relative(verifiedDir, filePath);

  if (
    !relativePath ||
    relativePath.startsWith('..') ||
    path.isAbsolute(relativePath)
  ) {
    return undefined;
  }

  const [groupFolder] = relativePath.split(path.sep);

  return GROUP_FOLDER_DEFAULT_VERSION[groupFolder];
};

export const applyDefaultGroupVersion = (
  songAsString: string,
  defaultVersion?: string,
): string => {
  if (!defaultVersion) {
    return songAsString;
  }

  const songAST = parse(songAsString);

  if (songAST.version && songAST.version !== UNSET_META) {
    return songAsString;
  }

  return print({
    ...songAST,
    version: defaultVersion,
  });
};
