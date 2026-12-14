import {
  expireWebhookAttemptContract,
  getWebhookDeliveryContract,
  listWebhookAttemptsContract,
  releaseWebhookRetryContract,
  setWebhookDeliveryContract,
} from '../../contracts/webhook_attempts.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { presentWebhookAttempt } from '../webhook_attempt_presentation.ts';

/**
 * Routes that let a test decide when a bot's webhook delivery attempts time out and when their
 * retries are sent, and inspect each attempt. These are emulator controls, not Telegram behavior.
 */
export function registerWebhookDeliveryRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerRead(getWebhookDeliveryContract, ({ params: { botId } }, session) => {
    const result = session.webhookAttempts.getScheduling(botId);
    return result.found
      ? { status: 200, body: { scheduling: result.scheduling } }
      : { status: 404, body: { reason: result.reason } };
  });

  registrar.registerAction(setWebhookDeliveryContract, ({ params: { botId }, body }, session) => {
    const result = session.webhookAttempts.setScheduling(botId, body.scheduling);
    return result.found
      ? { status: 200, body: { scheduling: result.scheduling } }
      : { status: 404, body: { reason: result.reason } };
  });

  registrar.registerRead(listWebhookAttemptsContract, ({ params: { botId } }, session) => {
    const result = session.webhookAttempts.listAttempts(botId);
    return result.found
      ? { status: 200, body: { webhook_attempts: result.attempts.map(presentWebhookAttempt) } }
      : { status: 404, body: { reason: result.reason } };
  });

  registrar.registerAction(
    releaseWebhookRetryContract,
    ({ params: { botId, webhookAttemptId } }, session) => {
      const result = session.webhookAttempts.releaseRetry(botId, webhookAttemptId);
      if (result.released) {
        return { status: 200, body: presentWebhookAttempt(result.attempt) };
      }
      return result.reason === 'retry_not_waiting'
        ? { status: 409, body: { reason: result.reason } }
        : { status: 404, body: { reason: result.reason } };
    },
  );

  registrar.registerSettlingAction(
    expireWebhookAttemptContract,
    ({ params: { botId, webhookAttemptId } }, session) => {
      const admission = session.webhookAttempts.admitAttemptExpiry(botId, webhookAttemptId);
      if (!admission.expired) {
        return admission.reason === 'attempt_not_in_flight'
          ? { status: 409, body: { reason: admission.reason } }
          : { status: 404, body: { reason: admission.reason } };
      }
      return {
        settle: async () => ({
          status: 200,
          body: presentWebhookAttempt(await admission.waitForSettlement()),
        }),
      };
    },
  );
}
