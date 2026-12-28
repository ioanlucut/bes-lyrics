import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getConversionProblems,
  getLogExcerpt,
  getMetadataProblems,
  toSafeLogLine,
} from './proPresenterPreview.js';
import { parse } from './songParser.js';
import { print } from './songPrinter.js';
import { SongFile } from './types.js';

const RUN_DIR = '2026-12-28-10:30:00';
const STALE_HASH = 'abc123';

const createSong = (id: string, name: string): SongFile => ({
  content: print(
    parse(`[title]\n${name} {id: {${id}}}\n\n[sequence]\nv1\n\n[v1]\nText\n`),
  ),
  fileName: `${name}.txt`,
  filePath: `verified/${name}.txt`,
});

const FIRST_SONG = createSong('id1', 'Întâi');
const SECOND_SONG = createSong('id2', 'Second');
const SONGS = [FIRST_SONG, SECOND_SONG];

const getHash = ({ content }: SongFile) =>
  content.match(/contentHash: \{(\w+)}/)?.[1] as string;

const withContent = (song: SongFile, from: string | RegExp, to: string) => ({
  ...song,
  content: song.content.replace(from, to),
});

const toManifestEntry = (song: SongFile, id: string) => ({
  id,
  fileName: song.fileName,
  contentHash: getHash(song),
});

const FIRST_ENTRY = toManifestEntry(FIRST_SONG, 'id1');
const SECOND_ENTRY = toManifestEntry(SECOND_SONG, 'id2');

describe('proPresenterPreview', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bes-preview-spec-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe('getMetadataProblems', () => {
    it('accepts songs whose committed ID and hash are current', () => {
      expect(getMetadataProblems(SONGS)).toEqual([]);
    });

    it('rejects an empty library', () => {
      expect(getMetadataProblems([])).toEqual(['There are no songs to check.']);
    });

    it.each([
      ['missing', /id: \{id1}, /, ''],
      ['blank', 'id: {id1}', 'id: { }'],
      ['unset', 'id: {id1}', 'id: {*}'],
    ])('rejects a %s ID instead of generating one', (_, from, to) => {
      expect(getMetadataProblems([withContent(FIRST_SONG, from, to)])).toEqual([
        'Întâi.txt: the `id` is missing.',
      ]);
    });

    it('rejects an ID used by two songs', () => {
      expect(
        getMetadataProblems([FIRST_SONG, createSong('id1', 'Second')]),
      ).toEqual(['The `id` "id1" is used by: Întâi.txt, Second.txt.']);
    });

    it.each([
      ['missing', /, contentHash: \{\w+}/, ''],
      ['unset', /contentHash: \{\w+}/, 'contentHash: {*}'],
      ['too short', /contentHash: \{\w+}/, 'contentHash: {abc12}'],
      ['not hexadecimal', /contentHash: \{\w+}/, 'contentHash: {xyz123}'],
    ])('rejects a %s hash', (_, from, to) => {
      expect(getMetadataProblems([withContent(FIRST_SONG, from, to)])).toEqual([
        'Întâi.txt: the `contentHash` is missing or is not 6 hexadecimal digits.',
      ]);
    });

    it.each([
      ['the hash', /contentHash: \{\w+}/, `contentHash: {${STALE_HASH}}`],
      ['the lyrics', '\nText\n', '\nChanged text\n'],
    ])('rejects a well-formed hash after a change to %s', (_, from, to) => {
      const [problem, ...otherProblems] = getMetadataProblems([
        withContent(FIRST_SONG, from, to),
      ]);

      expect(problem).toMatch(
        /^Întâi\.txt: the `contentHash` "\w{6}" is stale; the song's hash is "\w{6}"\.$/,
      );
      expect(otherProblems).toEqual([]);
    });

    it('names a song that cannot be parsed and still checks the others', () => {
      const problems = getMetadataProblems([
        { ...FIRST_SONG, content: '[title]\nTitle\n\n[sequence]' },
        withContent(SECOND_SONG, 'id: {id2}', 'id: {*}'),
      ]);

      expect(problems).toEqual([
        expect.stringMatching(/^Întâi\.txt: the song cannot be read: /),
        'Second.txt: the `id` is missing.',
      ]);
    });

    it('does not read metadata from text outside a title section', () => {
      const content = FIRST_SONG.content.replace('[title]\n', '');

      expect(
        getMetadataProblems([{ ...FIRST_SONG, content }, FIRST_SONG]),
      ).toEqual(['Întâi.txt: the song does not start with `[title]`.']);
    });

    it('rejects a title section without content', () => {
      expect(
        getMetadataProblems([{ ...FIRST_SONG, content: '[title]' }]),
      ).toEqual([
        expect.stringMatching(/^Întâi\.txt: the song cannot be read: /),
      ]);
    });

    it('reports a shared ID together with other metadata problems', () => {
      expect(
        getMetadataProblems([
          FIRST_SONG,
          createSong('id1', 'Second'),
          { ...FIRST_SONG, content: '', fileName: 'Empty.txt' },
        ]),
      ).toEqual([
        'Empty.txt: the song does not start with `[title]`.',
        'The `id` "id1" is used by: Întâi.txt, Second.txt.',
      ]);
    });
  });

  describe('getConversionProblems', () => {
    const writeOutput = (
      proFiles: Record<string, string> = {
        'Întâi.pro': 'pro',
        'Second.pro': 'pro',
      },
      manifest = JSON.stringify({
        updatedOn: RUN_DIR,
        inventory: [FIRST_ENTRY, SECOND_ENTRY],
      }),
    ) => {
      fs.mkdirSync(path.join(tempDir, RUN_DIR));
      fs.writeFileSync(path.join(tempDir, RUN_DIR, 'manifest.json'), manifest);
      Object.entries(proFiles).forEach(([fileName, content]) => {
        fs.writeFileSync(path.join(tempDir, RUN_DIR, fileName), content);
      });
    };

    it('accepts one presentation and one manifest entry per song', () => {
      writeOutput();

      expect(getConversionProblems(SONGS, tempDir)).toEqual([]);
    });

    it('rejects an empty library', () => {
      writeOutput({}, JSON.stringify({ updatedOn: RUN_DIR, inventory: [] }));

      expect(getConversionProblems([], tempDir)).toEqual([
        'There are no songs to check.',
      ]);
    });

    it('rejects an output folder without a run', () => {
      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        'Expected one timestamped folder in the output, found: nothing.',
      ]);
    });

    it('rejects a file in place of the run folder', () => {
      fs.writeFileSync(path.join(tempDir, RUN_DIR), '');

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        `Expected one timestamped folder in the output, found: ${RUN_DIR}.`,
      ]);
    });

    it('rejects a complete run in a folder without a timestamp', () => {
      writeOutput(
        undefined,
        JSON.stringify({
          updatedOn: 'latest',
          inventory: [FIRST_ENTRY, SECOND_ENTRY],
        }),
      );
      fs.renameSync(path.join(tempDir, RUN_DIR), path.join(tempDir, 'latest'));

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        'Expected one timestamped folder in the output, found: latest.',
      ]);
    });

    it('rejects anything next to the run folder', () => {
      writeOutput();
      fs.mkdirSync(path.join(tempDir, '2026-12-28-10:30:01'));

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        `Expected one timestamped folder in the output, found: ${RUN_DIR}, 2026-12-28-10:30:01.`,
      ]);
    });

    it('rejects a missing, an empty and an unexpected presentation', () => {
      writeOutput({ 'Întâi.pro': '', 'Extra.pro': 'pro' });

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        'Întâi.pro: the presentation is empty.',
        'Second.pro: the presentation is missing.',
        'Extra.pro: no song produces this file.',
      ]);
    });

    // A lookup by path would find `second.pro` on macOS and Windows.
    it('rejects a presentation whose name differs only in case', () => {
      writeOutput({ 'Întâi.pro': 'pro', 'second.pro': 'pro' });

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        'Second.pro: the presentation is missing.',
        'second.pro: no song produces this file.',
      ]);
    });

    it('rejects a folder in place of a presentation', () => {
      writeOutput({ 'Întâi.pro': 'pro' });
      fs.mkdirSync(path.join(tempDir, RUN_DIR, 'Second.pro'));

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        'Second.pro: the presentation is missing.',
      ]);
    });

    it('rejects two songs that produce the same presentation', () => {
      writeOutput(
        { 'Întâi.pro': 'pro' },
        JSON.stringify({ updatedOn: RUN_DIR, inventory: [FIRST_ENTRY] }),
      );

      expect(getConversionProblems([FIRST_SONG, FIRST_SONG], tempDir)).toEqual([
        'Întâi.pro: 2 songs produce this file.',
      ]);
    });

    it.each([
      ['a missing entry', [FIRST_ENTRY]],
      ['a repeated entry', [FIRST_ENTRY, SECOND_ENTRY, SECOND_ENTRY]],
      ['a different ID', [FIRST_ENTRY, { ...SECOND_ENTRY, id: 'other' }]],
      [
        'a different hash',
        [FIRST_ENTRY, { ...SECOND_ENTRY, contentHash: STALE_HASH }],
      ],
    ])('rejects a manifest with %s', (_, inventory) => {
      writeOutput(undefined, JSON.stringify({ updatedOn: RUN_DIR, inventory }));

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        'Second.txt: the manifest must list the song once, with its committed `id` and `contentHash`.',
      ]);
    });

    it.each([
      ['another song', { ...FIRST_ENTRY, fileName: 'Extra.txt' }, 'Extra.txt'],
      ['no song', null, 'undefined'],
    ])('rejects a manifest entry for %s', (_, entry, fileName) => {
      writeOutput(
        undefined,
        JSON.stringify({
          updatedOn: RUN_DIR,
          inventory: [FIRST_ENTRY, SECOND_ENTRY, entry],
        }),
      );

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        `${fileName}: the manifest lists a song that does not exist.`,
      ]);
    });

    it.each([
      ['invalid JSON', '{'],
      ['no inventory', JSON.stringify({ updatedOn: RUN_DIR })],
      [
        'another run',
        JSON.stringify({
          updatedOn: '2026-12-28-10:30:01',
          inventory: [FIRST_ENTRY, SECOND_ENTRY],
        }),
      ],
    ])('rejects a manifest with %s', (_, manifest) => {
      writeOutput(undefined, manifest);

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        `manifest.json: not a readable manifest of the run ${RUN_DIR}.`,
      ]);
    });

    it('rejects a missing manifest', () => {
      writeOutput();
      fs.rmSync(path.join(tempDir, RUN_DIR, 'manifest.json'));

      expect(getConversionProblems(SONGS, tempDir)).toEqual([
        `manifest.json: not a readable manifest of the run ${RUN_DIR}.`,
      ]);
    });
  });

  describe('getLogExcerpt', () => {
    const LYRIC = 'Un vers destul de lung';
    const song = withContent(SECOND_SONG, '\nText\n', `\n${LYRIC}\nDa\n`);

    it('keeps the last lines and says that earlier ones were left out', () => {
      const log = Array.from({ length: 50 }, (_, index) => `line ${index}`);
      const excerpt = getLogExcerpt(log.join('\n'), [song]);

      expect(excerpt).toHaveLength(41);
      expect(excerpt[0]).toBe('(earlier output left out)');
      expect(excerpt[1]).toBe('line 10');
      expect(excerpt.at(-1)).toBe('line 49');
    });

    it('shortens long lines and drops blank ones', () => {
      expect(getLogExcerpt(`\n \n${'a'.repeat(400)}\n`, [song])).toEqual([
        `${'a'.repeat(300)}...`,
      ]);
    });

    it.each([
      ['a lyrics line', LYRIC],
      ['a short lyrics line', '  Da'],
      ['lyrics inside other text', `{"content":"${LYRIC}\\nDa"}`],
    ])('hides %s', (_, line) => {
      expect(getLogExcerpt(line, [song])).toEqual(['(lyrics hidden)']);
    });

    it('keeps file names that repeat a lyrics line, and section markers', () => {
      const line = `Failed at "/out/${LYRIC} - Ana.pro": [v1]`;

      expect(
        getLogExcerpt(`${line}\n[v1]`, [
          { ...song, fileName: `${LYRIC} - Ana.txt` },
        ]),
      ).toEqual([line, '[v1]']);
    });
  });

  describe('toSafeLogLine', () => {
    it.each([
      ['colors', '\u001b[31mBroken\u001b[39m', 'Broken'],
      ['line breaks', 'a\r\n::error::b', 'a  ::error::b'],
      ['old-style workflow commands', 'a ##[error]b', 'a ## [error]b'],
    ])('neutralizes %s', (_, line, expected) => {
      expect(toSafeLogLine(line)).toBe(expected);
    });
  });

  // Runs the real command against a stand-in converter.
  describe('verify:propresenter', () => {
    const WRITE_OUTPUT = `
      const fs = require('fs');
      const { LOCAL_OUT_DIR, LOCAL_SOURCE_DIR, CONNECT_TO_G_DRIVE, TZ } = process.env;
      if (CONNECT_TO_G_DRIVE !== 'false' || TZ !== 'Europe/Bucharest') process.exit(9);
      if (!require('path').isAbsolute(LOCAL_SOURCE_DIR)) process.exit(9);
      if (fs.readdirSync(LOCAL_OUT_DIR).length) process.exit(9);
      fs.writeFileSync('out-dir.txt', LOCAL_OUT_DIR);
      const dir = LOCAL_OUT_DIR + '/${RUN_DIR}';
      fs.mkdirSync(dir);
      fs.writeFileSync(dir + '/Second.pro', 'pro');
      fs.writeFileSync(dir + '/manifest.json', '${JSON.stringify({
        updatedOn: RUN_DIR,
        inventory: [SECOND_ENTRY],
      })}');
    `;

    const runValidator = (migratorDir: string, sourceDir: string) => {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'bin/proPresenterPreviewValidator.ts', migratorDir],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            ANY_TOKEN: 'any-token-value',
            CONNECT_TO_G_DRIVE: 'true',
            TMPDIR: tempDir,
            VERIFIED_DIR: sourceDir,
          },
        },
      );

      return { status, output: stdout + stderr };
    };

    const getLeftovers = () =>
      fs
        .readdirSync(tempDir)
        .filter((name) => name.startsWith('bes-propresenter-'));

    const runCommand = (converter: string, song = SECOND_SONG) => {
      const sourceDir = path.join(tempDir, 'verified');
      const migratorDir = path.join(tempDir, 'migrator');

      fs.mkdirSync(sourceDir);
      fs.mkdirSync(migratorDir);
      fs.writeFileSync(path.join(sourceDir, song.fileName), song.content);
      fs.writeFileSync(path.join(migratorDir, 'convert.cjs'), converter);
      fs.writeFileSync(
        path.join(migratorDir, 'package.json'),
        JSON.stringify({ scripts: { 'convert:local': 'node convert.cjs' } }),
      );

      return { ...runValidator(migratorDir, sourceDir), migratorDir };
    };

    it('passes on a complete conversion and removes its output', () => {
      const { status, output, migratorDir } = runCommand(
        `${WRITE_OUTPUT} console.log('Routine progress');`,
      );
      const outDir = fs.readFileSync(
        path.join(migratorDir, 'out-dir.txt'),
        'utf8',
      );

      expect(output).toContain('All 1 songs');
      expect(status).toBe(0);
      expect(output).not.toContain('Routine progress');
      expect(fs.existsSync(outDir)).toBe(false);
      expect(getLeftovers()).toEqual([]);
    });

    it('shows a bounded, inert end of both logs when the converter fails', () => {
      const { status, output } = runCommand(`
        const fs = require('fs');
        // More than the default \`maxBuffer\` of a captured child process.
        fs.writeSync(1, 'Routine progress\\n'.repeat(100000));
        fs.writeSync(1, '::error::Reason on stdout\\n##[group]Old command\\n');
        fs.writeSync(1, 'token: ' + process.env.ANY_TOKEN + '\\n');
        fs.writeSync(2, '::warning::Reason on stderr\\n');
        process.exitCode = 4;
      `);
      const lines = output.split('\n').map((line) => line.trim());

      expect(status).toBe(1);
      expect(output).toContain('The converter failed (exit code 4).');
      expect(output).toContain('Reason on stdout');
      expect(output).toContain('Reason on stderr');
      expect(output).toContain('token: undefined');
      expect(output.length).toBeLessThan(10_000);
      expect(lines.filter((line) => line.startsWith('::'))).toEqual([]);
      expect(output).not.toContain('##[');
      expect(getLeftovers()).toEqual([]);
    });

    it('names a missing converter before it reads the songs', () => {
      const migratorDir = path.join(tempDir, 'missing');
      const { status, output } = runValidator(
        migratorDir,
        path.join(tempDir, 'no-songs'),
      );

      expect(status).toBe(1);
      expect(output).toContain(
        `There is no converter in "${migratorDir}": package.json is missing.`,
      );
      expect(output).toContain('docs/architecture.md');
      expect(output).not.toContain('VERIFIED_DIR');
    });

    it('fails when the converter fails after writing complete output', () => {
      const { status, output } = runCommand(
        `${WRITE_OUTPUT} console.error('Converter broke'); process.exitCode = 3;`,
      );

      expect(status).toBe(1);
      expect(output).toContain('Converter broke');
      expect(output).toContain('The converter failed (exit code 3).');
    });

    it('fails when the converter succeeds without writing anything', () => {
      const { status, output } = runCommand('');

      expect(status).toBe(1);
      expect(output).toContain('Expected one timestamped folder');
    });

    it('explains how to refresh metadata and does not convert', () => {
      const { status, output, migratorDir } = runCommand(
        WRITE_OUTPUT,
        withContent(SECOND_SONG, 'id: {id2}', 'id: {*}'),
      );

      expect(status).toBe(1);
      expect(output).toContain('Second.txt: the `id` is missing.');
      expect(output).toContain('npm run meta:ci');
      expect(fs.existsSync(path.join(migratorDir, 'out-dir.txt'))).toBe(false);
    });
  });
});
