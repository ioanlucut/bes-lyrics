import fs from 'fs';

describe('deploy/propresenter.json', () => {
  // The values of `BES_CONFIG` in the deployed converter's `runner.ts`. A
  // change here changes how every song looks on the presentation computers.
  it('holds the settings that the deployed converter uses', () => {
    expect(
      JSON.parse(fs.readFileSync('deploy/propresenter.json', 'utf8')),
    ).toEqual({
      version: 1,
      arrangementName: 'BES',
      ccliSettings: {
        publisher: 'Biserica Emanuel Sibiu',
        author: 'Echipa Versuri',
        copyrightYear: 'current',
        album: 'Biserica Emanuel Sibiu {year}',
        songNumber: 0,
      },
      fontConfig: {
        name: 'CMGSans-BoldCnCAPS',
        size: 58,
        bold: true,
        family: 'CMG Sans Cn CAPS',
        face: 'Bold',
      },
      graphicSize: { width: 1920, height: 1080 },
      presentationCategory: 'Worship Songs ~ BES {year}',
      refMacroId: '3ffd01b7-104f-499f-aac9-a13135006d0e',
      refMacroName: 'Songs',
    });
  });
});
