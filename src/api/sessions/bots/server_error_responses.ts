import { INVALID_REQUEST_REASON } from '../../contracts/control_errors.ts';
import {
  listServerErrorResponsesContract,
  queueServerErrorResponsesContract,
} from '../../contracts/queued_bot_api_answers.ts';
import type { QueuedServerErrorResponses } from '../../../types/bot_server_error.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { readQueuedAnswerMethodName } from './queued_answer_method.ts';

/**
 * Routes that let a test make a bot's next Bot API calls fail with a server error before they run,
 * and list the answers still queued. These are emulator fault injection controls, not Telegram
 * behavior.
 */
export function registerServerErrorResponseRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    queueServerErrorResponsesContract,
    ({ params: { botId }, body }, session) => {
      const method = readQueuedAnswerMethodName(body.method);
      if (!method.valid) {
        return { status: 400, body: { reason: INVALID_REQUEST_REASON, issues: [method.issue] } };
      }
      const result = session.botServerErrors.queueServerErrorResponses(botId, {
        ...(method.methodName === undefined ? {} : { methodName: method.methodName }),
        errorCode: body.error_code,
        remainingCount: body.count,
      });
      return result.queued
        ? { status: 201, body: presentServerErrorResponses(result.responses) }
        : { status: 404, body: { reason: result.reason } };
    },
  );

  registrar.registerRead(listServerErrorResponsesContract, ({ params: { botId } }, session) => {
    const result = session.botServerErrors.listServerErrorResponses(botId);
    return result.found
      ? {
        status: 200,
        body: { server_error_responses: result.responses.map(presentServerErrorResponses) },
      }
      : { status: 404, body: { reason: result.reason } };
  });
}

function presentServerErrorResponses(
  { methodName, errorCode, remainingCount }: QueuedServerErrorResponses,
) {
  return {
    ...(methodName === undefined ? {} : { method: methodName }),
    error_code: errorCode,
    remaining_count: remainingCount,
  };
}
