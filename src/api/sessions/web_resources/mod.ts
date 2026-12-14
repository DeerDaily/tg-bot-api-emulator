import { INVALID_REQUEST_REASON } from '../../contracts/control_errors.ts';
import { registerWebResourceContract } from '../../contracts/web_resources.ts';
import type { WebResource } from '../../../types/web_resource.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { decodeBase64Content } from '../base64_content.ts';

/**
 * Routes that let tests register what the session's emulated web serves, from which Telegram
 * downloads the files bots send by URL.
 */
export function registerWebResourceRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(registerWebResourceContract, ({ body }, session) => {
    const content = decodeBase64Content(body.content_base64);
    if (content === undefined) {
      return {
        status: 400,
        body: {
          reason: INVALID_REQUEST_REASON,
          issues: [{
            source: 'body',
            path: ['content_base64'],
            code: 'invalid_value',
            message: 'Expected base64 text',
          }],
        },
      };
    }
    const result = session.webResources.registerWebResource({
      url: body.url,
      status: body.status,
      ...(body.content_type === undefined ? {} : { contentType: body.content_type }),
      ...(body.location === undefined ? {} : { location: body.location }),
      content,
    });
    return result.registered
      ? { status: 201, body: viewWebResource(result.resource) }
      : { status: 400, body: { reason: result.reason } };
  });
}

/** Shows a registered resource without its content, which the test supplied. */
function viewWebResource({ url, status, contentType, location, content }: WebResource) {
  return {
    url,
    status,
    ...(contentType === undefined ? {} : { content_type: contentType }),
    ...(location === undefined ? {} : { location }),
    content_length: content.length,
  };
}
