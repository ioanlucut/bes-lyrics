import fs from 'fs';
import path from 'path';

const WORKFLOWS_DIR = '.github/workflows';
const PREVIEW_WORKFLOW = 'propresenter_preview.yml';
const DEPLOY_WORKFLOW = 'deploy_to_gdrive.yml';

const readWorkflow = (fileName: string) =>
  fs.readFileSync(path.join(WORKFLOWS_DIR, fileName), 'utf8');

const getSteps = (workflow: string) => workflow.split(/^ {6}- /m).slice(1);

const getCheckouts = (workflow: string) =>
  getSteps(workflow).filter((step) => step.includes('uses: actions/checkout@'));

const getMigratorRefs = (workflow: string) =>
  getCheckouts(workflow)
    .filter((step) =>
      step.includes('repository: ioanlucut/bes-propres7-migrator\n'),
    )
    .map((step) => step.match(/^ {10}ref: (.+)$/m)?.[1]);

describe('workflows', () => {
  it('deploys and previews with the same converter commit', () => {
    const [deployRef, ...otherDeployRefs] = getMigratorRefs(
      readWorkflow(DEPLOY_WORKFLOW),
    );

    expect(deployRef).toMatch(/^[0-9a-f]{40}$/);
    expect(otherDeployRefs).toEqual([]);
    expect(getMigratorRefs(readWorkflow(PREVIEW_WORKFLOW))).toEqual([
      deployRef,
    ]);
  });

  // Only the current pin and the checkout example: the document also names
  // the first pin, which stays when the converter moves on.
  it.each([
    ['the current pin', /^Current pin: `(.+)`$/gm],
    ['the checkout example', /^git -C "\$migrator" checkout (.+)$/gm],
  ])('documents the deployed converter commit in %s', (_, pattern) => {
    const documentedRefs = Array.from(
      fs.readFileSync('docs/architecture.md', 'utf8').matchAll(pattern),
      ([, ref]) => ref,
    );

    expect(documentedRefs).toEqual(
      getMigratorRefs(readWorkflow(DEPLOY_WORKFLOW)),
    );
  });

  describe('ProPresenter preview', () => {
    const preview = readWorkflow(PREVIEW_WORKFLOW);

    it('runs only on pull requests, with read-only access', () => {
      expect(preview).toContain('\non: [ pull_request ]\n');
      expect(preview.match(/^ *permissions:\n.+$/gm)).toEqual([
        'permissions:\n  contents: read',
      ]);
      expect(preview).not.toMatch(/: write\b/);
    });

    it('has no secrets, uploads or persisted credentials', () => {
      expect(preview).not.toMatch(
        /secrets|token|upload|GDRIVE_|convert:remote/i,
      );
      expect(getCheckouts(preview)).toHaveLength(2);
      getCheckouts(preview).forEach((checkout) => {
        expect(checkout).toContain('persist-credentials: false');
      });
    });

    it('pins every action to a commit', () => {
      const actions = Array.from(
        preview.matchAll(/uses: (\S+)/g),
        ([, action]) => action,
      );

      expect(actions).toHaveLength(3);
      actions.forEach((action) => {
        expect(action).toMatch(/@[0-9a-f]{40}$/);
      });
    });
  });
});
