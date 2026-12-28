import fs from 'fs';
import path from 'path';
import { DS_STORE_FILE, GIT_KEEP_FILE, TXT_EXTENSION } from '../constants.js';

/**
 * Checks where the bundle goes: a new file, so an old bundle never passes for
 * the result of a failed run, and not in the repository, where it could be
 * committed.
 */
export const assertNewOutputPath: (
  outputPath: string | undefined,
  repositoryDir: string,
) => asserts outputPath is string = (outputPath, repositoryDir) => {
  if (!outputPath || !path.isAbsolute(outputPath)) {
    throw new Error('Pass --output with an absolute path.');
  }

  const outputDir = path.dirname(outputPath);

  if (!fs.statSync(outputDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('The folder of --output does not exist.');
  }

  const [realOutputDir, realRepositoryDir] = [outputDir, repositoryDir].map(
    (dir) => `${fs.realpathSync.native(dir)}${path.sep}`,
  );

  if (realOutputDir.startsWith(realRepositoryDir)) {
    throw new Error('--output must be outside the repository.');
  }

  if (fs.lstatSync(outputPath, { throwIfNoEntry: false })) {
    throw new Error('--output already exists; remove it or choose a new path.');
  }
};

/** Files that reading the songs would skip, so the library is incomplete. */
export const getUnexpectedFiles = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        !entry.isDirectory() &&
        ![DS_STORE_FILE, GIT_KEEP_FILE].includes(entry.name) &&
        !(entry.isFile() && path.extname(entry.name) === TXT_EXTENSION),
    )
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();

/**
 * The file appears under its name only when it is complete. Linking, unlike
 * renaming, fails when the name was taken in the meantime.
 */
export const writeNewFile = (filePath: string, content: string) => {
  const partialPath = `${filePath}.${process.pid}.partial`;

  try {
    fs.writeFileSync(partialPath, content, { flag: 'wx' });
    fs.linkSync(partialPath, filePath);
  } finally {
    fs.rmSync(partialPath, { force: true });
  }
};
