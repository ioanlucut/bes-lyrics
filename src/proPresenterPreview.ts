import fs from 'fs';
import { countBy, groupBy, isEqual } from 'lodash-es';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import {
  COMMA,
  EMPTY_STRING,
  NEW_LINE,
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
const RUN_DIR_NAME = /^\d{4}-\d{2}-\d{2}-\d{2}:\d{2}:\d{2}$/;
const NO_SONGS_PROBLEM = 'There are no songs to check.';

const LOG_LINES = 40;
const LOG_LINE_LENGTH = 300;
// Shorter lyrics lines, such as "Da", also occur inside unrelated words.
const MIN_LYRICS_LENGTH_INSIDE_LINE = 8;

type ManifestEntry = { contentHash: string; fileName: string; id: string };

const joinNames = (names: string[]) => names.join(`${COMMA}${SPACE_CHAR}`);

const startsWithTitle = (content: string) =>
  getSongInSectionTuples(content)[0] === SongSection.TITLE;

/**
 * Reads the ID and hash written in the song. `parse` cannot be used for this:
 * it generates a missing ID and replaces the hash with that of its input.
 */
export const getCommittedMeta = (content: string) => {
  const [, title] = getSongInSectionTuples(content);

  return getMetaSectionsFromTitle(
    startsWithTitle(content) && title ? title : EMPTY_STRING,
  );
};

export const hasId = ({ id }: Record<SongMeta, string>) =>
  Boolean(id) && id !== UNSET_META;

const getSongMetadataProblems = ({ content, fileName }: SongFile) => {
  if (!startsWithTitle(content)) {
    return [`${fileName}: the song does not start with \`[title]\`.`];
  }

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
  // Looked up by listed name: a path also matches a name in another case on
  // macOS and Windows.
  const outputEntries = new Map(
    fs
      .readdirSync(runDir, { withFileTypes: true })
      .filter(({ name }) => name !== MANIFEST_FILE_NAME)
      .map((entry) => [entry.name, entry]),
  );

  return [
    ...Object.entries(songCounts).flatMap(([proFileName, songCount]) => {
      if (songCount > 1) {
        return [`${proFileName}: ${songCount} songs produce this file.`];
      }

      if (!outputEntries.get(proFileName)?.isFile()) {
        return [`${proFileName}: the presentation is missing.`];
      }

      return fs.statSync(path.join(runDir, proFileName)).size
        ? []
        : [`${proFileName}: the presentation is empty.`];
    }),
    ...Array.from(outputEntries.keys())
      .sort()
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

  const outputEntries = fs.readdirSync(outDir, { withFileTypes: true });
  const [runEntry] = outputEntries;

  if (
    outputEntries.length !== 1 ||
    !runEntry.isDirectory() ||
    !RUN_DIR_NAME.test(runEntry.name)
  ) {
    const outputNames = outputEntries.map(({ name }) => name).sort();

    return [
      `Expected one timestamped folder in the output, found: ${joinNames(outputNames) || 'nothing'}.`,
    ];
  }

  const runDir = path.join(outDir, runEntry.name);

  return [
    ...getPresentationProblems(songs, runDir),
    ...getManifestProblems(songs, runDir),
  ];
};

/**
 * Makes a line safe for a GitHub Actions log: without control characters it
 * stays one line, and `##[` would be read as a command anywhere in it. The
 * caller adds a prefix, because `::` is a command at the start of a line.
 */
export const toSafeLogLine = (line: string) =>
  stripVTControlCharacters(line)
    .replace(/\p{Cc}/gu, SPACE_CHAR)
    .replaceAll('##[', '## [');

const createLyricsMatcher = (songs: SongFile[]) => {
  const lyrics = new Set(
    songs
      .flatMap(({ content }) => content.split(NEW_LINE))
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('[')),
  );
  const longLyrics = Array.from(lyrics).filter(
    (line) => line.length >= MIN_LYRICS_LENGTH_INSIDE_LINE,
  );
  // File names often repeat the first lyrics line, and errors need them.
  const fileNames = songs.flatMap(({ fileName }) => [
    fileName,
    `${path.basename(fileName, TXT_EXTENSION)}${PRO_EXTENSION}`,
  ]);

  return (line: string) => {
    const lineWithoutFileNames = fileNames.reduce(
      (text, fileName) => text.replaceAll(fileName, EMPTY_STRING),
      line,
    );

    return (
      lyrics.has(line.trim()) ||
      longLyrics.some((lyricsLine) => lineWithoutFileNames.includes(lyricsLine))
    );
  };
};

/** The bounded end of a converter log; hides lines with a full lyrics line. */
export const getLogExcerpt = (log: string, songs: SongFile[]) => {
  const hasLyrics = createLyricsMatcher(songs);
  const lines = log.split(NEW_LINE).filter((line) => line.trim());

  return [
    ...(lines.length > LOG_LINES ? ['(earlier output left out)'] : []),
    ...lines
      .slice(-LOG_LINES)
      .map(toSafeLogLine)
      .map((line) => {
        if (hasLyrics(line)) {
          return '(lyrics hidden)';
        }

        return line.length > LOG_LINE_LENGTH
          ? `${line.slice(0, LOG_LINE_LENGTH)}...`
          : line;
      }),
  ];
};
