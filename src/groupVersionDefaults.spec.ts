import path from 'path';
import {
  applyDefaultGroupVersion,
  getDefaultVersionForFilePath,
  GROUP_FOLDER_DEFAULT_VERSION,
} from './groupVersionDefaults.js';

const SONG_WITHOUT_VERSION = `[title]
Ce mă spală de păcat? {alternative: {*}, composer: {*}, writer: {*}, arranger: {*}, interpreter: {*}, band: {*}, key: {*}, tempo: {*}, tags: {*}, version: {*}, genre: {*}, rcId: {*}, id: {h64mkU7dx6wXyhjP3P6uYL}, contentHash: {d29087}}

[sequence]
v1

[v1]
Ce mă spală de păcat?
`;

const SONG_WITH_VERSION = `[title]
Ce mă spală de păcat? {alternative: {*}, composer: {*}, writer: {*}, arranger: {*}, interpreter: {*}, band: {*}, key: {*}, tempo: {*}, tags: {*}, version: {grupe SD}, genre: {*}, rcId: {*}, id: {h64mkU7dx6wXyhjP3P6uYL}, contentHash: {d29087}}

[sequence]
v1

[v1]
Ce mă spală de păcat?
`;

describe('groupVersionDefaults', () => {
  describe('getDefaultVersionForFilePath', () => {
    const verifiedDir = path.join('/repo', 'verified');

    it.each(Object.entries(GROUP_FOLDER_DEFAULT_VERSION))(
      'returns default version for %s',
      (folder, expectedVersion) => {
        expect(
          getDefaultVersionForFilePath(
            path.join(verifiedDir, folder, 'Cantec.txt'),
            verifiedDir,
          ),
        ).toEqual(expectedVersion);
      },
    );

    it('returns undefined for folders without a default version', () => {
      expect(
        getDefaultVersionForFilePath(
          path.join(verifiedDir, 'all', 'Cantec.txt'),
          verifiedDir,
        ),
      ).toBeUndefined();
      expect(
        getDefaultVersionForFilePath(
          path.join(verifiedDir, 'trupe_lauda_si_inchinare', 'Cantec.txt'),
          verifiedDir,
        ),
      ).toBeUndefined();
    });

    it('returns undefined for files outside the verified directory', () => {
      expect(
        getDefaultVersionForFilePath(
          path.join('/repo', 'candidates', 'cor_mixt', 'Cantec.txt'),
          verifiedDir,
        ),
      ).toBeUndefined();
    });
  });

  describe('applyDefaultGroupVersion', () => {
    it('sets the default version when version is unset', () => {
      const updated = applyDefaultGroupVersion(
        SONG_WITHOUT_VERSION,
        'Școala duminicală',
      );

      expect(updated).toContain('version: {Școala duminicală}');
      expect(updated).toContain('id: {h64mkU7dx6wXyhjP3P6uYL}');
    });

    it('preserves an explicit version', () => {
      expect(
        applyDefaultGroupVersion(SONG_WITH_VERSION, 'Școala duminicală'),
      ).toEqual(SONG_WITH_VERSION);
    });

    it('leaves the song unchanged when no default version applies', () => {
      expect(applyDefaultGroupVersion(SONG_WITHOUT_VERSION)).toEqual(
        SONG_WITHOUT_VERSION,
      );
    });
  });
});
