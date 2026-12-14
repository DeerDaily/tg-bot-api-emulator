import { downloadFileContract } from '../../contracts/files.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { getFileContentType } from '../file_download.ts';

/**
 * Routes that let tests read the files of a session's messages by `file_unique_id`, which, unlike
 * `file_id`, is the same for every user.
 */
export function registerFileRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerRead(downloadFileContract, ({ params }, session) => {
    const file = session.mediaFiles.findFileByUniqueId(params.fileUniqueId);
    return file === undefined
      ? { status: 404, body: { reason: 'file_not_found' } }
      : { status: 200, body: file.content, mediaType: getFileContentType(file) };
  });
}
