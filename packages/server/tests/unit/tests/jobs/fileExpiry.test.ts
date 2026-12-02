import { sweepExpiredFiles } from 'src/lib/fileDeletion';
import * as fileRemoval from 'src/lib/fileRemoval';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { captureEvents } from '../../fixtures/eventCapture';
import { authenticatedTestClient } from '../../testClient';

/**
 * The expired-file sweep, driven as the scheduler tick (unit tests never
 * import `server.ts`). Reads already answer `404` past `expires_at`; the sweep
 * is what deletes the bytes and the row, announced as `files.deleted`.
 */
describe('expired file sweep', () => {
  let adminToken: string;
  let projectId: string;

  const upload = async (body: Record<string, unknown>): Promise<string> => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/files/upload/base64')
      .send({
        project_id: projectId,
        content: Buffer.from('swept').toString('base64'),
        content_type: 'text/plain',
        ...body,
      });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  /** Whether `action` announced `fileId` deleted. */
  const announcesDeleted = async (args: {
    fileId: string;
    action: () => Promise<unknown>;
  }) => {
    const events = await captureEvents({
      type: 'files.deleted',
      where: (event) => {
        return event.resourceId === args.fileId;
      },
      action: args.action,
    });
    return events.length === 1;
  };

  /** The row survives the sweep: a read in real time still finds it. */
  const expectKept = async (fileId: string) => {
    const read = await authenticatedTestClient(adminToken).get(
      `/api/v1/files/${fileId}`
    );
    expect(read.status).toBe(200);
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'fileexpiry',
      policyActions: [],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
  });

  test('deletes a file once its expires_at has passed', async () => {
    const fileId = await upload({ filename: 'due.txt', expires_in: 60 });

    const deleted = await announcesDeleted({
      fileId,
      action: () => {
        return sweepExpiredFiles({ now: new Date(Date.now() + 120 * 1000) });
      },
    });

    expect(deleted).toBe(true);
  });

  test('without a clock, deletes what has expired by now', async () => {
    const fileId = await upload({ filename: 'now.txt', expires_in: 3600 });
    await authenticatedTestClient(adminToken)
      .patch(`/api/v1/files/${fileId}/metadata`)
      .send({ expires_at: new Date(Date.now() - 1000).toISOString() });

    const deleted = await announcesDeleted({
      fileId,
      action: () => {
        return sweepExpiredFiles();
      },
    });

    expect(deleted).toBe(true);
  });

  test('a file whose deletion fails is left for the next sweep', async () => {
    const fileId = await upload({ filename: 'retry.txt', expires_in: 60 });
    const later = new Date(Date.now() + 120 * 1000);
    // Fails this file only: the sweep is global, so other suites' expired
    // files are removed in the same pass, in no fixed order.
    const realRemoveFile = fileRemoval.removeFile;
    const removal = jest
      .spyOn(fileRemoval, 'removeFile')
      .mockImplementation(async (args) => {
        if (args.file.publicId === fileId) {
          throw new Error('storage unavailable');
        }
        return realRemoveFile(args);
      });
    try {
      await sweepExpiredFiles({ now: later });
    } finally {
      removal.mockRestore();
    }
    await expectKept(fileId);

    const second = await announcesDeleted({
      fileId,
      action: () => {
        return sweepExpiredFiles({ now: later });
      },
    });

    expect(second).toBe(true);
  });

  test('leaves a file whose expires_at is still ahead', async () => {
    const fileId = await upload({ filename: 'ahead.txt', expires_in: 3600 });

    await sweepExpiredFiles({ now: new Date(Date.now() + 60 * 1000) });

    await expectKept(fileId);
  });

  test('leaves a file without a lifetime', async () => {
    const fileId = await upload({ filename: 'forever.txt' });

    await sweepExpiredFiles({
      now: new Date(Date.now() + 365 * 24 * 3600 * 1000),
    });

    await expectKept(fileId);
  });

  test('a single-use file no generation read is deleted at its ceiling', async () => {
    const fileId = await upload({
      filename: 'never-read.txt',
      delete_after: 'generation',
    });

    const deleted = await announcesDeleted({
      fileId,
      action: () => {
        return sweepExpiredFiles({
          now: new Date(Date.now() + 25 * 3600 * 1000),
        });
      },
    });

    expect(deleted).toBe(true);
  });
});
