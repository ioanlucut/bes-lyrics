import assert from 'node:assert';
import path from 'path';
import {
  getVerifiedDir,
  lyricsFileNameReprocessor,
  NEW_LINE,
  readTxtFilesRecursively,
} from '../src/index.js';
import './env.js';

const runValidator = async (dir: string) => {
  const filePaths = await readTxtFilesRecursively(dir);
  const duplicates =
    lyricsFileNameReprocessor.findDuplicateBasenames(filePaths);

  assert.strictEqual(
    duplicates.length,
    0,
    [
      'Duplicate song file names found across verified/ (ProPresenter flattens all subfolders into one library):',
      ...duplicates.map(
        ({ filePaths: collidingPaths }) =>
          `- ${collidingPaths
            .map((filePath) => path.relative(dir, filePath))
            .join(' <-> ')}`,
      ),
      'Set {version: ...} (or band/interpreter) in [title] metadata and run `npm run meta:ci` so each file name is unique.',
    ].join(NEW_LINE),
  );
};

// ---
// RUN
// ---
await runValidator(getVerifiedDir());
