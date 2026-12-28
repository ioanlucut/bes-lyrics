import fs from 'fs';
import path from 'path';
import { DS_STORE_FILE, GIT_KEEP_FILE, TXT_EXTENSION } from '../constants.js';

/**
 * Checks where the bundle goes: a new file, so an old bundle never passes for
 * the result of a failed run, and not in the repository, where it could be
 * committed. Returns the path without links, because a link could point
 * elsewhere by the time the bundle is written.
 */
export const resolveNewOutputPath = (
  outputPath: string | undefined,
  repositoryDir: string,
) => {
  if (!outputPath || !path.isAbsolute(outputPath)) {
    throw new Error('Pass --output with an absolute path.');
  }

  // `path.basename` would drop the separator and name a file after all.
  if (outputPath.endsWith(path.sep)) {
    throw new Error('--output must name a file, not a folder.');
  }

  const outputDir = path.dirname(outputPath);

  if (!fs.statSync(outputDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('The folder of --output does not exist.');
  }

  const [realOutputDir, realRepositoryDir] = [outputDir, repositoryDir].map(
    (dir) => fs.realpathSync.native(dir),
  );

  if (
    `${realOutputDir}${path.sep}`.startsWith(`${realRepositoryDir}${path.sep}`)
  ) {
    throw new Error('--output must be outside the repository.');
  }

  const realOutputPath = path.join(realOutputDir, path.basename(outputPath));

  if (fs.lstatSync(realOutputPath, { throwIfNoEntry: false })) {
    throw new Error('--output already exists; remove it or choose a new path.');
  }

  return realOutputPath;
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
  // Before `try`: a file that exists already belongs to someone else.
  const partialFile = fs.openSync(partialPath, 'wx');

  try {
    try {
      fs.writeFileSync(partialFile, content);
    } finally {
      fs.closeSync(partialFile);
    }
    fs.linkSync(partialPath, filePath);
  } finally {
    fs.rmSync(partialPath, { force: true });
  }
};
