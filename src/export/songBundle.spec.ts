import { parse } from '../songParser.js';
import { print } from '../songPrinter.js';
import type { SongFile } from '../types.js';
import { createSongBundle, getSongBundleProblems } from './songBundle.js';

const FIRST_ID = 'ExampLeSongLantern1111';
const SECOND_ID = 'ExampLeSongBeLLs222222';

const createSong = ({
  body = '[sequence]\nv1\n\n[v1]\nText',
  fileName = 'Lantern.txt',
  id = FIRST_ID,
  title = 'Lantern',
}: {
  body?: string;
  fileName?: string;
  id?: string;
  title?: string;
} = {}): SongFile => ({
  content: print(parse(`[title]\n${title} {id: {${id}}}\n\n${body}\n`)),
  fileName,
  filePath: `verified/${fileName}`,
});

const SONG = createSong();

const withContent = (from: string | RegExp, to: string): SongFile => ({
  ...SONG,
  content: SONG.content.replace(from, to),
});

/** Gives an edited song the hash that the metadata bot would write. */
const withCurrentHash = (song: SongFile): SongFile => {
  const [, hash] = print(parse(song.content)).match(
    /contentHash: \{(\w+)}/,
  ) as RegExpMatchArray;

  return {
    ...song,
    content: song.content.replace(
      /contentHash: \{\w+}/,
      `contentHash: {${hash}}`,
    ),
  };
};

describe('songBundle', () => {
  describe('createSongBundle', () => {
    it('writes exactly the fields of version 1', () => {
      expect(createSongBundle([SONG])).toEqual({
        version: 1,
        songs: [
          {
            fileName: 'Lantern.txt',
            id: FIRST_ID,
            contentHash: SONG.content.match(/contentHash: \{(\w+)}/)?.[1],
            title: 'Lantern',
            sections: [{ id: 'v1', text: 'Text' }],
            sequence: ['v1'],
          },
        ],
      });
    });

    it('keeps the order of the file, repeats and split sections', () => {
      const song = createSong({
        body: '[sequence]\nv1.1,v1.2,c,v2,c,c,e\n\n[c]\nChorus\n\n[v1.1]\nOne\n\n[v1.2]\nTwo\n\n[e]\nEnd\n\n[v2]\nThree',
      });
      const [{ sections, sequence }] = createSongBundle([song]).songs;

      expect(sections).toEqual([
        { id: 'c', text: 'Chorus' },
        { id: 'v1.1', text: 'One' },
        { id: 'v1.2', text: 'Two' },
        { id: 'e', text: 'End' },
        { id: 'v2', text: 'Three' },
      ]);
      expect(sequence).toEqual(['v1.1', 'v1.2', 'c', 'v2', 'c', 'c', 'e']);
      expect(getSongBundleProblems([song])).toEqual([]);
    });

    it.each([
      ['an unnumbered first chorus', ['c', 'c2']],
      ['a split first chorus', ['c1.1', 'c1.2', 'c2']],
      ['split sections of every kind', ['p1.1', 'p1.2', 'b1.1', 'b1.2', 's2']],
    ])('keeps the codes of %s', (_, codes) => {
      const song = createSong({
        body: [
          `[sequence]\n${codes.join(',')}`,
          ...codes.map((code) => `[${code}]\nText of ${code}`),
        ].join('\n\n'),
      });
      const [{ sections, sequence }] = createSongBundle([song]).songs;

      expect(getSongBundleProblems([song])).toEqual([]);
      expect(sequence).toEqual(codes);
      expect(sections.map(({ id }) => id)).toEqual(codes);
    });

    it('keeps line breaks and whitespace inside a text', () => {
      const text = 'One  two \n  three\n\nfour';
      const song = withCurrentHash(withContent('\nText\n', `\n${text}\n`));

      expect(getSongBundleProblems([song])).toEqual([]);
      expect(createSongBundle([song]).songs[0].sections).toEqual([
        { id: 'v1', text },
      ]);
    });

    it('keeps the given order of songs and their exact file names', () => {
      const songs = [
        createSong({ fileName: 'b - Second!.txt', id: SECOND_ID }),
        SONG,
      ];

      expect(getSongBundleProblems(songs)).toEqual([]);
      expect(
        createSongBundle(songs).songs.map(({ fileName }) => fileName),
      ).toEqual(['b - Second!.txt', 'Lantern.txt']);
    });
  });

  describe('getSongBundleProblems', () => {
    it('rejects an empty library', () => {
      expect(getSongBundleProblems([])).toEqual([
        'There are no songs to check.',
      ]);
    });

    it('accepts songs that share a hash', () => {
      expect(
        getSongBundleProblems([
          SONG,
          { ...createSong({ id: SECOND_ID }), fileName: 'Other.txt' },
        ]),
      ).toEqual([]);
    });

    it.each([
      ['missing ID', /id: \{Ex\w+}, /, '', 'the `id` is missing'],
      ['unset ID', `{${FIRST_ID}}`, '{*}', 'the `id` is missing'],
      ['missing hash', /, contentHash: \{\w+}/, '', '`contentHash` is missing'],
      [
        'unset hash',
        /contentHash: \{\w+}/,
        'contentHash: {*}',
        '`contentHash` is missing',
      ],
      [
        'uppercase hash',
        /contentHash: \{\w+}/,
        'contentHash: {ABCDEF}',
        '`contentHash` is missing or is not 6 hexadecimal digits',
      ],
      ['stale hash', '\nText\n', '\nNew text\n', 'is stale'],
      ['missing title', /^\[title]\n/, '', 'does not start with `[title]`'],
      ['missing sequence', '[sequence]\nv1\n\n', '', '[sequence] is missing'],
      ['missing section', '\nv1\n', '\nv1,c\n', 'missing as a [c] section'],
      ['unknown section', '\nv1\n', '\nv1,x\n', 'Unknown "x" section'],
      ['empty section', '\nText\n', '\n', 'cannot be read'],
      ['invalid UTF-8', 'Text', 'Te\uFFFDxt', 'characters that are not'],
      ['Windows line break', 'Text', 'Te\r\nxt', 'characters that are not'],
      ['tab', 'Text', 'Te\txt', 'characters that are not'],
      ['decomposed letter', 'Text', 'Ta\u0306t', 'characters that are not'],
    ])('rejects a song with a(n) %s', (_, from, to, problem) => {
      const problems = getSongBundleProblems([withContent(from, to)]);

      expect(problems.join('\n')).toContain(problem);
      problems.forEach((line) => {
        expect(line).toMatch(/^Lantern\.txt: /);
      });
    });

    it.each([
      ['too short', 'id1'],
      ['too long', `${FIRST_ID}1`],
      ['with a character outside Base58', FIRST_ID.replace('S', '0')],
      ['of one repeated character', '1'.repeat(22)],
    ])('rejects an ID that is %s', (_, id) => {
      expect(getSongBundleProblems([createSong({ id })])).toEqual([
        'Lantern.txt: the `id` is not a short UUID of 22 Base58 characters.',
      ]);
    });

    const HASH = SONG.content.match(/contentHash: \{(\w+)}/)?.[1] as string;

    // Reading these like any other metadata gives the right ID and hash.
    it.each([
      [
        'id',
        'fragments',
        `id: {${FIRST_ID.slice(0, 5)}}{${FIRST_ID.slice(5)}}`,
      ],
      ['id', 'a space before its value', `id: { ${FIRST_ID}}`],
      ['id', 'a space after its value', `id: {${FIRST_ID} }`],
      ['id', 'no braces', `id: ${FIRST_ID}`],
      ['id', 'two pairs of braces', `id: {{${FIRST_ID}}}`],
      ['id', 'the same value twice', `id: {${FIRST_ID}}, id: {${FIRST_ID}}`],
      ['id', 'an earlier value', `id: {${SECOND_ID}}, id: {${FIRST_ID}}`],
      ['id', 'an earlier broken value', `id: {bad, id: {${FIRST_ID}}`],
      ['id', 'an earlier value without braces', `id: bad, id: {${FIRST_ID}}`],
      ['id', 'its value inside another field', `tags: {a, id: ${FIRST_ID}}`],
      [
        'contentHash',
        'fragments',
        `contentHash: {${HASH.slice(0, 2)}}{${HASH.slice(2)}}`,
      ],
      ['contentHash', 'a space before its value', `contentHash: { ${HASH}}`],
      ['contentHash', 'a space after its value', `contentHash: {${HASH} }`],
      ['contentHash', 'no braces', `contentHash: ${HASH}`],
      [
        'contentHash',
        'the same value twice',
        `contentHash: {${HASH}}, contentHash: {${HASH}}`,
      ],
      [
        'contentHash',
        'an earlier broken value',
        `contentHash: {}bad, contentHash: {${HASH}}`,
      ],
    ])('rejects an `%s` with %s', (key, _, entry) => {
      expect(
        getSongBundleProblems([
          withContent(new RegExp(`\\b${key}: \\{\\w+}`), entry),
        ]),
      ).toContain(
        `Lantern.txt: the metadata must be \`key: {value}\` pairs in one pair of braces, with exactly one \`${key}\`.`,
      );
    });

    it.each([
      ['an empty file', ''],
      ['a title without content', '[title]'],
    ])('rejects %s', (_, content) => {
      const problems = getSongBundleProblems([{ ...SONG, content }]);

      expect(problems.join('\n')).toContain('with exactly one `id`.');
      expect(problems.join('\n')).toContain('with exactly one `contentHash`.');
    });

    it('accepts punctuation in the title and in other metadata', () => {
      const song = withContent(
        /alternative: \{\*}(.*)tags: \{\*}/,
        'alternative: {One, two: three (4)!}$1tags: {a; b, c - id}',
      );

      expect(getSongBundleProblems([song])).toEqual([]);
      expect(createSongBundle([song]).songs[0]).toMatchObject({
        contentHash: HASH,
        id: FIRST_ID,
        title: 'Lantern',
      });
      expect(
        getSongBundleProblems([createSong({ title: 'Lantern, one: (two)!' })]),
      ).toEqual([]);
    });

    it('rejects an ID used by two songs', () => {
      expect(
        getSongBundleProblems([SONG, createSong({ fileName: 'Other.txt' })]),
      ).toEqual([
        `The \`id\` "${FIRST_ID}" is used by: Lantern.txt, Other.txt.`,
      ]);
    });

    it.each([
      ['starting with a dot', '.Lantern.txt'],
      ['starting with a space', ' Lantern.txt'],
      ['with a space before the extension', 'Lantern .txt'],
      ['with a colon', 'Lan:tern.txt'],
      ['with a backslash', 'Lan\\tern.txt'],
      ['with a line separator', 'Lan\u2028tern.txt'],
      ['with an uppercase extension', 'Lantern.TXT'],
      ['without a name', '.txt'],
      ['longer than 255 bytes', `${'ș'.repeat(126)}.txt`],
    ])('rejects a file name %s', (_, fileName) => {
      expect(getSongBundleProblems([{ ...SONG, fileName }])).toContain(
        `${fileName}: the file name must be a visible .txt name of up to 255 bytes, without \`/\`, \`\\\`, \`:\` or control characters.`,
      );
    });

    it('accepts a file name of exactly 255 bytes', () => {
      const fileName = `${'ș'.repeat(125)}s.txt`;

      expect(getSongBundleProblems([{ ...SONG, fileName }])).toEqual([]);
    });

    // The last pair differs in lower case only without the extension, because
    // a Greek sigma has another form at the end of a word.
    it.each([
      ['case', 'Lantern.txt', 'LANTERN.txt'],
      ['Unicode composition', 'Întâi.txt', 'Întâi.txt'.normalize('NFD')],
      ['case of the name without its extension', 'ας.txt', 'ΑΣ.txt'],
    ])('rejects file names that differ only in %s', (_, first, second) => {
      const problems = getSongBundleProblems([
        createSong({ fileName: first }),
        createSong({ fileName: second, id: SECOND_ID }),
      ]);

      expect(
        problems.filter((problem) => problem.includes('same presentation')),
      ).toEqual([
        `These files would give the same presentation: verified/${first}, verified/${second}.`,
      ]);
    });

    it.each([
      ['a second title', '\n[v1]\n', '\n[title]\nOther\n\n[v1]\n'],
      ['a second sequence', '\n[v1]\n', '\n[sequence]\nv1\n\n[v1]\n'],
      [
        'the sequence after a section',
        /\[sequence]\nv1\n\n(\[v1]\nText)\n/,
        '$1\n\n[sequence]\nv1\n',
      ],
    ])('rejects %s', (_, from, to) => {
      const problems = getSongBundleProblems([
        withCurrentHash(withContent(from, to)),
      ]);

      expect(problems.join('\n')).toContain(
        'Lantern.txt: the song must have one `[title]`, then one `[sequence]`, then its sections.',
      );
    });

    it.each([
      ['uppercase', 'V1'],
      ['unfinished', 'c2.'],
    ])('rejects an %s section code', (_, code) => {
      const song = createSong({
        // Sung twice, because the printer completes a code that occurs once.
        body: `[sequence]\n${code},${code}\n\n[${code}]\nText`,
      });

      expect(getSongBundleProblems([song])).toEqual([
        `Lantern.txt: "${code}" is not a section code such as v1, v1.2, c, c2, c1.1 or e.`,
      ]);
    });

    it('rejects a repeated section', () => {
      expect(
        getSongBundleProblems([
          withContent('\n[v1]\nText\n', '\n[v1]\nText\n\n[v1]\nMore\n'),
        ]).join('\n'),
      ).toContain('There are duplicates: [v1]');
    });

    it.each([
      ['an opening brace', 'Te{xt'],
      ['a closing brace', 'Te}xt'],
      ['an escaped letter before a digit', 'Textă1'],
      ['an escaped quote before a digit', '„1'],
    ])('rejects a text with %s', (_, text) => {
      expect(
        getSongBundleProblems([
          createSong({ body: `[sequence]\nv1\n\n[v1]\n${text}` }),
        ]),
      ).toEqual([
        'Lantern.txt: the text of [v1] has characters that ProPresenter slides do not support, such as `{`, `}` or a digit right after a letter with diacritics or a quote.',
      ]);
    });

    it('accepts every character that slides support', () => {
      const text = 'ÂâĂăÎîȘșȚț”„’‘ 1 (a)! b?';

      expect(
        getSongBundleProblems([
          createSong({ body: `[sequence]\nv1\n\n[v1]\n${text}` }),
        ]),
      ).toEqual([]);
    });

    it.each([
      ['two lines', 'Two\nlines'],
      ['no text', ''],
    ])('rejects a title with %s', (_, title) => {
      expect(getSongBundleProblems([createSong({ title })])).toEqual([
        'Lantern.txt: the title must be one line of text.',
      ]);
    });

    // This title gives a real hash of zeros, which the converter rejects.
    it('rejects a current hash of only zeros', () => {
      const song = createSong({ title: 'Lantern 17215480' });

      expect(song.content).toContain('contentHash: {000000}');
      expect(getSongBundleProblems([song])).toEqual([
        'Lantern.txt: the `contentHash` must not be all zeros.',
      ]);
    });

    it('reports the problems of every song at once', () => {
      expect(
        getSongBundleProblems([
          createSong({ id: 'id1' }),
          createSong({ fileName: 'Other.txt', id: 'id2' }),
        ]),
      ).toHaveLength(2);
    });
  });
});
