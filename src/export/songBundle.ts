import { uniq } from 'lodash-es';
import path from 'path';
import { EMPTY_STRING, NEW_LINE } from '../constants.js';
import { getCharWithoutMarkup, getSongInSectionTuples } from '../core.js';
import { findDuplicateBasenames } from '../lyricsFileNameReprocessor.js';
import {
  getCommittedMeta,
  getMetadataProblems,
  hasId,
} from '../proPresenterPreview.js';
import { parse } from '../songParser.js';
import { getSongProblems } from '../songProblems.js';
import { SongFile, SongMeta, SongSection } from '../types.js';

const BUNDLE_VERSION = 1;

// The rules below are the input contract of the converter's deploy command:
// https://github.com/ioanlucut/bes-propres7-migrator/blob/main/docs/deploy-command.md
const SONG_ID = /^(?!(.)\1+$)[1-9A-HJ-NP-Za-km-z]{22}$/;
const ZERO_HASH = /^0+$/;
const SECTION_CODE =
  /^(?:v[1-9]\d*(?:\.[1-9]\d*)?|[pcbs](?:[2-9]|[1-9]\d+)?|[pcbs][1-9]\d*\.[1-9]\d*|e)$/;
const FILE_NAME = /^(?![.\s])[^/\\:\p{C}\p{Zl}\p{Zp}]*[^/\\:\p{C}\s]\.txt$/u;
const MAX_FILE_NAME_BYTES = 255;
const UNSUPPORTED_TEXT =
  /[^\n -~ÂâĂăÎîȘșȚț”„’‘]|[ÂâĂăÎîȘșȚț”„’‘]\d|[\\{}]|\$[$&`']/u;

// Values may hold commas and colons, but no braces.
const META_ENTRY = /(\w+)\s*:\s*\{([^{}]*)\}/;
const TITLE_WITH_META = new RegExp(
  `^[^{}]*\\{\\s*(${META_ENTRY.source}(?:\\s*,\\s*${META_ENTRY.source})*)\\s*\\}$`,
);

export type SongBundle = {
  version: typeof BUNDLE_VERSION;
  songs: {
    fileName: string;
    id: string;
    contentHash: string;
    title: string;
    sections: { id: string; text: string }[];
    sequence: string[];
  }[];
};

const toBundleSong = ({
  content,
  fileName,
}: SongFile): SongBundle['songs'][number] => {
  const { sectionOrder, sectionsMap, sequence, title } = parse(content);
  // Not from `parse`, which generates a missing ID and computes another hash.
  const { contentHash, id } = getCommittedMeta(content);

  return {
    fileName,
    id,
    contentHash,
    title,
    sections: sectionOrder.map((sectionIdentifier) => ({
      id: getCharWithoutMarkup(sectionIdentifier),
      text: sectionsMap[sectionIdentifier].content,
    })),
    sequence,
  };
};

/** Expects songs without any `getSongBundleProblems`. */
export const createSongBundle = (songs: SongFile[]): SongBundle => ({
  version: BUNDLE_VERSION,
  songs: songs.map(toBundleSong),
});

const hasBundleStructure = (content: string) => {
  const [title, sequence, ...sections] = getSongInSectionTuples(content).filter(
    (_, index) => index % 2 === 0,
  );

  return (
    title === SongSection.TITLE &&
    sequence === SongSection.SEQUENCE &&
    !sections.some((section) =>
      [SongSection.TITLE, SongSection.SEQUENCE].includes(section),
    )
  );
};

const getContentProblems = (song: SongFile) => {
  if (!hasBundleStructure(song.content)) {
    return [
      'the song must have one `[title]`, then one `[sequence]`, then its sections.',
    ];
  }

  const { contentHash, sections, title } = toBundleSong(song);

  return [
    ...(ZERO_HASH.test(contentHash)
      ? ['the `contentHash` must not be all zeros.']
      : []),
    ...(!title || title.includes(NEW_LINE)
      ? ['the title must be one line of text.']
      : []),
    ...sections
      .filter(({ id }) => !SECTION_CODE.test(id))
      .map(
        ({ id }) =>
          `"${id}" is not a section code such as v1, v1.2, c, c2, c1.1 or e.`,
      ),
    ...sections
      .filter(({ text }) => UNSUPPORTED_TEXT.test(text))
      .map(
        ({ id }) =>
          `the text of [${id}] has characters that ProPresenter slides do not support, such as \`{\`, \`}\` or a digit right after a letter with diacritics or a quote.`,
      ),
  ];
};

/**
 * `getCommittedMeta` drops braces and keeps the last of repeated keys, so it
 * also reads an ID or hash from a damaged title. Such a title is rejected.
 */
const getMetaFormatProblems = (content: string) => {
  const [, title = EMPTY_STRING] = getSongInSectionTuples(content);
  const [, entries = EMPTY_STRING] = title.match(TITLE_WITH_META) ?? [];
  const writtenMeta = Array.from(
    entries.matchAll(new RegExp(META_ENTRY, 'g')),
    ([, key, value]) => ({ key, value: value.trim() }),
  );
  const parsedMeta = getCommittedMeta(content);

  return [SongMeta.ID, SongMeta.CONTENT_HASH]
    .filter((metaKey) => {
      const values = writtenMeta.filter(({ key }) => key === metaKey);

      return values.length !== 1 || values[0].value !== parsedMeta[metaKey];
    })
    .map(
      (metaKey) =>
        `the metadata must be \`key: {value}\` pairs in one pair of braces, with exactly one \`${metaKey}\`.`,
    );
};

const getProblemsOfSong = (song: SongFile) => {
  const { content, fileName } = song;
  const meta = getCommittedMeta(content);
  const songProblems = getSongProblems(fileName, content);

  return [
    ...(FILE_NAME.test(fileName) &&
    Buffer.byteLength(fileName) <= MAX_FILE_NAME_BYTES
      ? []
      : [
          `the file name must be a visible .txt name of up to ${MAX_FILE_NAME_BYTES} bytes, without \`/\`, \`\\\`, \`:\` or control characters.`,
        ]),
    ...getMetaFormatProblems(content),
    ...(hasId(meta) && !SONG_ID.test(meta[SongMeta.ID])
      ? ['the `id` is not a short UUID of 22 Base58 characters.']
      : []),
    // Only a song with a valid structure can be parsed for the other checks.
    ...(songProblems.length ? songProblems : getContentProblems(song)),
  ].map((problem) => `${fileName}: ${problem}`);
};

// The converter compares names with and without their extension, because the
// lower case of a letter can depend on what follows it.
const getFileNameCollisions = (songs: SongFile[]) => {
  const filePaths = songs.map(({ fileName, filePath }) =>
    path.join(path.dirname(filePath), fileName),
  );
  const pathsByStem = new Map(
    filePaths.map((filePath) => [
      path.join(path.dirname(filePath), path.parse(filePath).name),
      filePath,
    ]),
  );

  return uniq(
    [
      ...findDuplicateBasenames(filePaths).map((group) => group.filePaths),
      ...findDuplicateBasenames(Array.from(pathsByStem.keys())).map((group) =>
        group.filePaths.map((stem) => pathsByStem.get(stem)),
      ),
    ].map(
      (collidingPaths) =>
        `These files would give the same presentation: ${collidingPaths.join(', ')}.`,
    ),
  );
};

/** Everything that keeps a library from being exported, for all songs. */
export const getSongBundleProblems = (songs: SongFile[]) => [
  ...getMetadataProblems(songs),
  ...getFileNameCollisions(songs),
  ...songs.flatMap(getProblemsOfSong),
];
