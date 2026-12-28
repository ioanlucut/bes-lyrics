import fs from 'fs';
import { countBy, groupBy, isEqual } from 'lodash-es';
import path from 'path';
import {
  COMMA,
  EMPTY_STRING,
  SPACE_CHAR,
  TXT_EXTENSION,
  UNSET_META,
} from './constants.js';
import { getMetaSectionsFromTitle, getSongInSectionTuples } from './core.js';
import { parse } from './songParser.js';
import { print } from './songPrinter.js';
import { SongFile, SongMeta, SongSection } from './types.js';

const CONTENT_HASH = /^[0-9a-f]{6}$/;
const MANIFEST_FILE_NAME = 'manifest.json';
const PRO_EXTENSION = '.pro';
const NO_SONGS_PROBLEM = 'There are no songs to check.';

type ManifestEntry = { contentHash: string; fileName: string; id: string };

const joinNames = (names: string[]) => names.join(`${COMMA}${SPACE_CHAR}`);

/**
 * Reads the ID and hash written in the song. `parse` cannot be used for this:
 * it generates a missing ID and replaces the hash with that of its input.
 */
const getCommittedMeta = (content: string) => {
  const sectionTuples = getSongInSectionTuples(content);
  const title = sectionTuples[sectionTuples.indexOf(SongSection.TITLE) + 1];

  return getMetaSectionsFromTitle(title ?? EMPTY_STRING);
};

const hasId = ({ id }: Record<SongMeta, string>) =>
  Boolean(id) && id !== UNSET_META;

const getSongMetadataProblems = ({ content, fileName }: SongFile) => {
  let canonicalHash: string;

  try {
    canonicalHash = getCommittedMeta(print(parse(content)))[
      SongMeta.CONTENT_HASH
    ];
  } catch (error: unknown) {
    return [
      `${fileName}: the song cannot be read: ${(error as Error).message}`,
    ];
  }

  const committedMeta = getCommittedMeta(content);
  const { contentHash } = committedMeta;
  const problems: string[] = [];

  if (!hasId(committedMeta)) {
    problems.push(`${fileName}: the \`id\` is missing.`);
  }

  if (!CONTENT_HASH.test(contentHash)) {
    problems.push(
      `${fileName}: the \`contentHash\` is missing or is not 6 hexadecimal digits.`,
    );
  } else if (contentHash !== canonicalHash) {
    problems.push(
      `${fileName}: the \`contentHash\` "${contentHash}" is stale; the song's hash is "${canonicalHash}".`,
    );
  }

  return problems;
};

/**
 * The deploy finds changed songs by their committed ID and hash, so both must
 * be present and current before the songs are converted.
 */
export const getMetadataProblems = (songs: SongFile[]) => {
  if (!songs.length) {
    return [NO_SONGS_PROBLEM];
  }

  const songsById = groupBy(
    songs.filter(({ content }) => hasId(getCommittedMeta(content))),
    ({ content }) => getCommittedMeta(content).id,
  );

  return [
    ...songs.flatMap(getSongMetadataProblems),
    ...Object.entries(songsById)
      .filter(([, songsWithId]) => songsWithId.length > 1)
      .map(
        ([id, songsWithId]) =>
          `The \`id\` "${id}" is used by: ${joinNames(songsWithId.map(({ fileName }) => fileName))}.`,
      ),
  ];
};

const getPresentationProblems = (songs: SongFile[], runDir: string) => {
  const songCounts = countBy(
    songs,
    ({ fileName }) =>
      `${path.basename(fileName, TXT_EXTENSION)}${PRO_EXTENSION}`,
  );
  const outputFileNames = fs
    .readdirSync(runDir)
    .filter((fileName) => fileName !== MANIFEST_FILE_NAME)
    .sort();

  return [
    ...Object.entries(songCounts).flatMap(([proFileName, songCount]) => {
      if (songCount > 1) {
        return [`${proFileName}: ${songCount} songs produce this file.`];
      }

      const stats = fs.statSync(path.join(runDir, proFileName), {
        throwIfNoEntry: false,
      });

      if (!stats?.isFile()) {
        return [`${proFileName}: the presentation is missing.`];
      }

      return stats.size ? [] : [`${proFileName}: the presentation is empty.`];
    }),
    ...outputFileNames
      .filter((fileName) => !Object.hasOwn(songCounts, fileName))
      .map((fileName) => `${fileName}: no song produces this file.`),
  ];
};

const readInventory = (runDir: string) => {
  try {
    const { inventory, updatedOn } = JSON.parse(
      fs.readFileSync(path.join(runDir, MANIFEST_FILE_NAME), 'utf8'),
    );

    return Array.isArray(inventory) && updatedOn === path.basename(runDir)
      ? (inventory as (ManifestEntry | null)[])
      : undefined;
  } catch {
    return undefined;
  }
};

const getManifestProblems = (songs: SongFile[], runDir: string) => {
  const inventory = readInventory(runDir);

  if (!inventory) {
    return [
      `${MANIFEST_FILE_NAME}: not a readable manifest of the run ${path.basename(runDir)}.`,
    ];
  }

  const entriesByFileName = groupBy(inventory, (entry) => entry?.fileName);
  const songFileNames = new Set(songs.map(({ fileName }) => fileName));

  return [
    ...songs
      .filter(({ content, fileName }) => {
        const { id, contentHash } = getCommittedMeta(content);

        return !isEqual(entriesByFileName[fileName], [
          { id, fileName, contentHash },
        ]);
      })
      .map(
        ({ fileName }) =>
          `${fileName}: the manifest must list the song once, with its committed \`id\` and \`contentHash\`.`,
      ),
    ...Object.keys(entriesByFileName)
      .filter((fileName) => !songFileNames.has(fileName))
      .map(
        (fileName) =>
          `${fileName}: the manifest lists a song that does not exist.`,
      ),
  ];
};

/**
 * Checks what the converter wrote to an output folder that was empty before
 * the run: a timestamped folder with one presentation per song and a manifest.
 */
export const getConversionProblems = (songs: SongFile[], outDir: string) => {
  if (!songs.length) {
    return [NO_SONGS_PROBLEM];
  }

  const outputNames = fs.readdirSync(outDir).sort();

  if (outputNames.length !== 1) {
    return [
      `Expected one timestamped folder in the output, found: ${joinNames(outputNames) || 'nothing'}.`,
    ];
  }

  const runDir = path.join(outDir, outputNames[0]);

  return [
    ...getPresentationProblems(songs, runDir),
    ...getManifestProblems(songs, runDir),
  ];
};
