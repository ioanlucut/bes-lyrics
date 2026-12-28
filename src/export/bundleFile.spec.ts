import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parse } from '../songParser.js';
import { print } from '../songPrinter.js';
import {
  getUnexpectedFiles,
  resolveNewOutputPath,
  writeNewFile,
} from './bundleFile.js';

const SONG = print(
  parse(
    '[title]\nLantern {id: {ExampLeSongLantern1111}}\n\n[sequence]\nv1\n\n[v1]\nShine on the bay\n',
  ),
);

describe('bundleFile', () => {
  let tempDir: string;
  let repositoryDir: string;
  let verifiedDir: string;
  let outputPath: string;

  beforeEach(() => {
    tempDir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'bes-export-spec-')),
    );
    repositoryDir = path.join(tempDir, 'repository');
    verifiedDir = path.join(repositoryDir, 'verified');
    outputPath = path.join(tempDir, 'out', 'bundle.json');
    fs.mkdirSync(path.join(verifiedDir, 'band'), { recursive: true });
    fs.mkdirSync(path.dirname(outputPath));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe('resolveNewOutputPath', () => {
    it('accepts a new file outside the repository', () => {
      expect(resolveNewOutputPath(outputPath, repositoryDir)).toBe(outputPath);
    });

    it('returns the path without links', () => {
      const link = path.join(tempDir, 'link');
      fs.symlinkSync(path.dirname(outputPath), link);

      expect(
        resolveNewOutputPath(path.join(link, 'bundle.json'), repositoryDir),
      ).toBe(outputPath);
    });

    it('accepts a sibling folder whose name starts like the repository', () => {
      const sibling = `${repositoryDir}-out`;
      fs.mkdirSync(sibling);

      expect(() =>
        resolveNewOutputPath(path.join(sibling, 'bundle.json'), repositoryDir),
      ).not.toThrow();
    });

    it.each([undefined, '', 'bundle.json', '../bundle.json'])(
      'rejects %p, which is not an absolute path',
      (relativePath) => {
        expect(() => resolveNewOutputPath(relativePath, repositoryDir)).toThrow(
          'Pass --output with an absolute path.',
        );
      },
    );

    it('rejects a path that ends like a folder', () => {
      expect(() =>
        resolveNewOutputPath(`${outputPath}/`, repositoryDir),
      ).toThrow('--output must name a file, not a folder.');
    });

    it('rejects a missing folder', () => {
      expect(() =>
        resolveNewOutputPath(path.join(tempDir, 'no', 'b.json'), repositoryDir),
      ).toThrow('The folder of --output does not exist.');
    });

    it('rejects the repository, its folders and links to them', () => {
      const link = path.join(tempDir, 'link');
      fs.symlinkSync(path.join(verifiedDir, 'band'), link);

      [repositoryDir, path.join(verifiedDir, 'band'), link].forEach((dir) => {
        expect(() =>
          resolveNewOutputPath(path.join(dir, 'bundle.json'), repositoryDir),
        ).toThrow('--output must be outside the repository.');
      });
    });

    it('rejects an existing file, folder and broken link', () => {
      const file = path.join(tempDir, 'file.json');
      const brokenLink = path.join(tempDir, 'broken.json');
      fs.writeFileSync(file, '');
      fs.symlinkSync(path.join(tempDir, 'missing'), brokenLink);

      [file, path.dirname(outputPath), brokenLink].forEach((existingPath) => {
        expect(() => resolveNewOutputPath(existingPath, repositoryDir)).toThrow(
          '--output already exists; remove it or choose a new path.',
        );
      });
    });
  });

  describe('getUnexpectedFiles', () => {
    it('finds everything that would be left out of the export', () => {
      ['band/Song.txt', '.DS_Store', 'Song.TXT', 'band/notes.md'].forEach(
        (name) => fs.writeFileSync(path.join(verifiedDir, name), ''),
      );
      fs.symlinkSync(
        path.join(verifiedDir, 'band', 'Song.txt'),
        path.join(verifiedDir, 'Link.txt'),
      );

      expect(getUnexpectedFiles(verifiedDir)).toEqual([
        'Link.txt',
        'Song.TXT',
        'band/notes.md',
      ]);
    });
  });

  describe('writeNewFile', () => {
    it('writes the whole content and nothing else', () => {
      writeNewFile(outputPath, 'content');

      expect(fs.readFileSync(outputPath, 'utf8')).toBe('content');
      expect(fs.readdirSync(path.dirname(outputPath))).toEqual(['bundle.json']);
    });

    it('keeps a file that appeared meanwhile and removes its own', () => {
      fs.writeFileSync(outputPath, 'other');

      expect(() => writeNewFile(outputPath, 'content')).toThrow('EEXIST');
      expect(fs.readFileSync(outputPath, 'utf8')).toBe('other');
      expect(fs.readdirSync(path.dirname(outputPath))).toEqual(['bundle.json']);
    });

    it('keeps a partial file that it did not create', () => {
      const partialPath = `${outputPath}.${process.pid}.partial`;
      fs.writeFileSync(partialPath, 'other');

      expect(() => writeNewFile(outputPath, 'content')).toThrow('EEXIST');
      expect(fs.readFileSync(partialPath, 'utf8')).toBe('other');
      expect(fs.existsSync(outputPath)).toBe(false);
    });

    it('closes and removes its partial file when writing fails', () => {
      const openSync = jest.spyOn(fs, 'openSync');
      const closeSync = jest.spyOn(fs, 'closeSync');
      jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {
        throw new Error('ENOSPC');
      });

      try {
        expect(() => writeNewFile(outputPath, 'content')).toThrow('ENOSPC');
        expect(openSync).toHaveBeenCalledTimes(1);
        expect(closeSync.mock.calls).toEqual([
          [openSync.mock.results[0].value],
        ]);
      } finally {
        jest.restoreAllMocks();
      }
      expect(fs.readdirSync(path.dirname(outputPath))).toEqual([]);
    });
  });

  // Runs the real command in a copy of the tooling with an invented library,
  // because it accepts no other library than the `verified/` next to it.
  describe('export:propresenter', () => {
    const runExport = (
      args = ['--output', outputPath],
      nodeArgs: string[] = [],
    ) => {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          ...nodeArgs,
          'bin/proPresenterBundleExporter.ts',
          ...args,
        ],
        {
          cwd: repositoryDir,
          encoding: 'utf8',
          env: { ...process.env, VERIFIED_DIR: './verified/band' },
        },
      );

      return { status, output: stdout + stderr };
    };

    const getOutputFiles = () => fs.readdirSync(path.dirname(outputPath));

    beforeEach(() => {
      ['bin', 'src', 'package.json', 'tsconfig.json'].forEach((name) =>
        fs.cpSync(name, path.join(repositoryDir, name), { recursive: true }),
      );
      fs.symlinkSync(
        path.resolve('node_modules'),
        path.join(repositoryDir, 'node_modules'),
      );
      fs.writeFileSync(path.join(verifiedDir, 'band', 'Lantern.txt'), SONG);
    });

    it('writes the bundle without printing lyrics', () => {
      const { status, output } = runExport();

      expect(output).toContain(`Exported 1 songs to ${outputPath}.`);
      expect(output).not.toContain('Shine');
      expect(status).toBe(0);
      expect(JSON.parse(fs.readFileSync(outputPath, 'utf8'))).toEqual({
        version: 1,
        songs: [
          {
            fileName: 'Lantern.txt',
            id: 'ExampLeSongLantern1111',
            contentHash: SONG.match(/contentHash: \{(\w+)}/)?.[1],
            title: 'Lantern',
            sections: [{ id: 'v1', text: 'Shine on the bay' }],
            sequence: ['v1'],
          },
        ],
      });
      expect(getOutputFiles()).toEqual(['bundle.json']);
    });

    it('writes nothing when one song of the library has a problem', () => {
      fs.writeFileSync(
        path.join(verifiedDir, 'Other.txt'),
        SONG.replace(/id: \{Ex\w+}/, 'id: {*}'),
      );
      const { status, output } = runExport();

      expect(status).toBe(1);
      expect(output).toContain('- Other.txt: the `id` is missing.');
      expect(getOutputFiles()).toEqual([]);
    });

    it('reads the whole library when the environment names a part of it', () => {
      fs.writeFileSync(
        path.join(verifiedDir, 'Other.txt'),
        SONG.replace('Lantern1111', 'BeLLs222222'),
      );

      expect(runExport().output).toContain('Exported 2 songs');
    });

    it('writes nothing when a file would be left out', () => {
      fs.writeFileSync(path.join(verifiedDir, 'Song.TXT'), SONG);
      const { status, output } = runExport();

      expect(status).toBe(1);
      expect(output).toContain('- Song.TXT: not a regular .txt file.');
      expect(getOutputFiles()).toEqual([]);
    });

    it('fails for a library without songs', () => {
      fs.rmSync(path.join(verifiedDir, 'band'), { recursive: true });
      const { status, output } = runExport();

      expect(status).toBe(1);
      expect(output).toContain('contains no songs');
      expect(getOutputFiles()).toEqual([]);
    });

    it('does not replace the bundle of an earlier run', () => {
      fs.writeFileSync(outputPath, 'earlier');
      const { status, output } = runExport();

      expect(status).toBe(1);
      expect(output).toContain('--output already exists');
      expect(fs.readFileSync(outputPath, 'utf8')).toBe('earlier');
    });

    it('writes to the checked folder when a link to it changes meanwhile', () => {
      const link = path.join(tempDir, 'link');
      const preload = path.join(tempDir, 'retarget.mjs');
      fs.symlinkSync(path.dirname(outputPath), link);
      // Songs are read after the output path is checked and before writing.
      fs.writeFileSync(
        preload,
        `import fs from 'fs';
        const { readdir } = fs.promises;
        fs.promises.readdir = (...args) => {
          fs.rmSync(${JSON.stringify(link)});
          fs.symlinkSync(${JSON.stringify(repositoryDir)}, ${JSON.stringify(link)});
          return readdir(...args);
        };`,
      );
      const { status, output } = runExport(
        ['--output', path.join(link, 'bundle.json')],
        ['--import', preload],
      );

      expect(fs.readlinkSync(link)).toBe(repositoryDir);
      expect(fs.existsSync(path.join(repositoryDir, 'bundle.json'))).toBe(
        false,
      );
      expect(getOutputFiles()).toEqual(['bundle.json']);
      expect(output).toContain(`Exported 1 songs to ${outputPath}.`);
      expect(status).toBe(0);
    });

    it('rejects an --output that ends like a folder and writes nothing', () => {
      const { status, output } = runExport(['--output', `${outputPath}/`]);

      expect(status).toBe(1);
      expect(output).toContain('--output must name a file, not a folder.');
      expect(getOutputFiles()).toEqual([]);
    });

    it('rejects a repeated --output and writes neither file', () => {
      const { status, output } = runExport([
        '--output',
        outputPath,
        '--output',
        `${outputPath}.other`,
      ]);

      expect(status).toBe(1);
      expect(output).toContain('Pass --output only once.');
      expect(getOutputFiles()).toEqual([]);
    });

    it.each([
      ['no arguments', []],
      ['an unknown option', ['--dir', 'verified']],
    ])('fails for %s', (_, args) => {
      const { status } = runExport(args);

      expect(status).toBe(1);
      expect(getOutputFiles()).toEqual([]);
    });
  });
});
