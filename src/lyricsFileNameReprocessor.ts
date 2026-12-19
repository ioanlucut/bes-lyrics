import { find, isEmpty, isEqual, negate, trim, uniq } from 'lodash-es';
import path from 'path';
import {
  EMPTY_STRING,
  NAME_SEPARATOR,
  NULL,
  SEMICOLON,
  TXT_EXTENSION,
  UNSET_META,
} from './constants.js';
import { getMetaSectionsFromTitle, getTitleByRawSection } from './core.js';
import { SongMeta } from './types.js';

const getCleanVersion = (title: string) => {
  if (!title) {
    return title;
  }

  return title
    .replaceAll('!', EMPTY_STRING)
    .replaceAll(',', EMPTY_STRING)
    .replaceAll('/', EMPTY_STRING)
    .replaceAll(':', EMPTY_STRING)
    .replaceAll(';', EMPTY_STRING)
    .replaceAll('?', EMPTY_STRING)
    .replaceAll('’', EMPTY_STRING)
    .replaceAll('‘', EMPTY_STRING)
    .replaceAll('”', EMPTY_STRING)
    .replaceAll('„', EMPTY_STRING)
    .replaceAll('„', EMPTY_STRING)
    .replaceAll('â', 'a')
    .replaceAll('Â', 'A')
    .replaceAll('Î', 'I')
    .replaceAll('î', 'i')
    .replaceAll('ă', 'a')
    .replaceAll('Ă', 'A')
    .replaceAll('Ș', 'S')
    .replaceAll('ș', 's')
    .replaceAll('Ț', 'T')
    .replaceAll('ț', 't');
};

export const deriveFromTitle = (titleContent: string) => {
  const [title] = getTitleByRawSection(titleContent);
  const metaSections = getMetaSectionsFromTitle(titleContent);

  const getSectionBy = (metaKey: SongMeta) =>
    isEqual(metaSections[metaKey], UNSET_META)
      ? NULL
      : metaSections[metaKey]
          ?.split(SEMICOLON)
          ?.map(getCleanVersion)
          ?.map(trim)
          .join(NAME_SEPARATOR);

  return `${uniq(
    [
      find(
        [
          getSectionBy(SongMeta.BAND),
          getSectionBy(SongMeta.INTERPRETER),
          getSectionBy(SongMeta.COMPOSER),
          getSectionBy(SongMeta.WRITER),
          getSectionBy(SongMeta.ARRANGER),
        ],
        negate(isEmpty),
      ),
      trim(getCleanVersion(title)),
      getSectionBy(SongMeta.ALTERNATIVE),
      getSectionBy(SongMeta.VERSION),
    ].filter(Boolean),
  ).join(NAME_SEPARATOR)}${TXT_EXTENSION}`;
};

export type FileRename = { from: string; to: string };

export type RenamePlan = {
  renames: FileRename[];
  conflicts: FileRename[];
};

export type DuplicateBasenameGroup = {
  normalizedFileName: string;
  filePaths: string[];
};

// ProPresenter flattens all verified subfolders into one library, and macOS /
// Windows file systems ignore case and decompose Unicode accents.
export const toNormalizedFileNameKey = (filePath: string) =>
  path.basename(filePath).normalize('NFC').toLowerCase();

export const findDuplicateBasenames = (
  filePaths: string[],
): DuplicateBasenameGroup[] => {
  const byBasename = filePaths.reduce((groups, filePath) => {
    const key = toNormalizedFileNameKey(filePath);
    const existing = groups.get(key) ?? [];

    existing.push(filePath);
    groups.set(key, existing);

    return groups;
  }, new Map<string, string[]>());

  return Array.from(byBasename.entries())
    .filter(([, paths]) => paths.length > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([normalizedFileName, paths]) => ({
      normalizedFileName,
      filePaths: [...paths].sort((a, b) => a.localeCompare(b)),
    }));
};

/**
 * Plans renames without letting any song replace another or collide with a
 * song in another folder: a rename whose target basename matches another
 * song's file, or the target of a second rename, is a conflict instead.
 */
export const planFileRenames = (requestedRenames: FileRename[]): RenamePlan => {
  const existingCountByKey = requestedRenames.reduce(
    (counts, { from }) =>
      counts.set(
        toNormalizedFileNameKey(from),
        (counts.get(toNormalizedFileNameKey(from)) ?? 0) + 1,
      ),
    new Map<string, number>(),
  );
  const changedRenames = requestedRenames.filter(({ from, to }) => from !== to);
  const renameCountByTarget = changedRenames.reduce(
    (counts, { to }) =>
      counts.set(
        toNormalizedFileNameKey(to),
        (counts.get(toNormalizedFileNameKey(to)) ?? 0) + 1,
      ),
    new Map<string, number>(),
  );
  const isConflict = ({ from, to }: FileRename) => {
    const fromKey = toNormalizedFileNameKey(from);
    const toKey = toNormalizedFileNameKey(to);
    const existingCountAtTarget = existingCountByKey.get(toKey) ?? 0;

    return (
      renameCountByTarget.get(toKey) !== 1 ||
      (toKey !== fromKey
        ? existingCountAtTarget > 0
        : existingCountAtTarget > 1)
    );
  };

  return {
    renames: changedRenames.filter(negate(isConflict)),
    conflicts: changedRenames.filter(isConflict),
  };
};
