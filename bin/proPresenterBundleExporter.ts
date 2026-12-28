import chalk from 'chalk';
import { parseArgs } from 'util';
import {
  assertNewOutputPath,
  createSongBundle,
  ERROR_CODE,
  getSongBundleProblems,
  getUnexpectedFiles,
  getVerifiedDir,
  NEW_LINE,
  readSongFiles,
  toSafeLogLine,
  writeNewFile,
} from '../src/index.js';
import './env.js';

// Always the full library, whatever the environment says: the converter
// removes songs that are missing from the bundle.
const LIBRARY_DIR = './verified';

const reportFailure = (reason: string) => {
  console.log(chalk.red(`Nothing was exported. ${toSafeLogLine(reason)}`));
  process.exitCode = ERROR_CODE;
};

const runExport = async () => {
  const { output } = parseArgs({
    options: { output: { type: 'string' } },
  }).values;

  assertNewOutputPath(output, process.cwd());

  const dir = getVerifiedDir({ VERIFIED_DIR: LIBRARY_DIR });
  const songs = await readSongFiles(dir);
  const problems = [
    ...getUnexpectedFiles(dir).map(
      (fileName) => `${fileName}: not a regular .txt file.`,
    ),
    ...getSongBundleProblems(songs),
  ];

  if (problems.length) {
    problems.forEach((problem) => console.log(`- ${toSafeLogLine(problem)}`));
    reportFailure('Fix the problems above.');

    return;
  }

  writeNewFile(
    output,
    `${JSON.stringify(createSongBundle(songs), null, 2)}${NEW_LINE}`,
  );
  console.log(`Exported ${songs.length} songs to ${output}.`);
};

try {
  await runExport();
} catch (error: unknown) {
  reportFailure((error as Error).message);
}
