import { basePath } from 'hono/route';

import {
  abandonCheckoutAttemptContract,
  completeCheckoutAttemptContract,
  expireCheckoutAttemptContract,
  getCheckoutAttemptContract,
  submitCheckoutContract,
} from '../../contracts/checkouts.ts';
import type { ControlOperationRefusal } from '../../contracts/operation_contract.ts';
import { toBotApiInvoice } from '../../../types/bot_api.ts';
import type { CheckoutAttempt } from '../../../types/checkout.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';

/**
 * Routes through which an account checks out the invoices bots send to its private chats, reads
 * each checkout attempt with the bot's answer and its payment, and completes or abandons it, and
 * through which a test expires a pending attempt.
 */
export function registerCheckoutRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    submitCheckoutContract,
    ({ params: { accountId }, body }, session, context) => {
      const result = session.checkouts.submitCheckout({
        payerAccountId: accountId,
        botId: body.chat.botId,
        invoiceChatMessageId: body.message_id,
      });
      if (!result.submitted) {
        return refuseCheckoutSubmission(result.reason);
      }
      return {
        status: 201,
        headers: {
          Location: `${
            basePath(context)
          }/${session.id}/accounts/${accountId}/checkout-attempts/${result.attempt.id}`,
        },
        body: { checkout_attempt: presentCheckoutAttemptForPayer(result.attempt) },
      };
    },
  );

  registrar.registerRead(
    getCheckoutAttemptContract,
    ({ params: { accountId, checkoutAttemptId } }, session) => {
      const attempt = session.checkouts.getAccountCheckoutAttempt({
        accountId,
        attemptId: checkoutAttemptId,
      });
      return attempt === undefined
        ? { status: 404, body: { reason: 'checkout_attempt_not_found' } }
        : { status: 200, body: { checkout_attempt: presentCheckoutAttemptForPayer(attempt) } };
    },
  );

  registrar.registerAction(
    completeCheckoutAttemptContract,
    ({ params: { accountId, checkoutAttemptId } }, session) => {
      const result = session.checkouts.completeCheckoutAttempt({
        accountId,
        attemptId: checkoutAttemptId,
      });
      if (result.completed) {
        return {
          status: 200,
          body: { checkout_attempt: presentCheckoutAttemptForPayer(result.attempt) },
        };
      }
      return result.reason === 'checkout_attempt_not_found'
        ? { status: 404, body: { reason: result.reason } }
        : { status: 409, body: { reason: result.reason } };
    },
  );

  registrar.registerAction(
    abandonCheckoutAttemptContract,
    ({ params: { accountId, checkoutAttemptId } }, session) => {
      const result = session.checkouts.abandonCheckoutAttempt({
        accountId,
        attemptId: checkoutAttemptId,
      });
      if (result.abandoned) {
        return {
          status: 200,
          body: { checkout_attempt: presentCheckoutAttemptForPayer(result.attempt) },
        };
      }
      return result.reason === 'checkout_attempt_not_found'
        ? { status: 404, body: { reason: result.reason } }
        : { status: 409, body: { reason: result.reason } };
    },
  );

  registrar.registerAction(
    expireCheckoutAttemptContract,
    ({ params: { accountId, checkoutAttemptId } }, session) => {
      const result = session.checkouts.expireCheckoutAttempt({
        accountId,
        attemptId: checkoutAttemptId,
      });
      if (result.expired) {
        return {
          status: 200,
          body: { checkout_attempt: presentCheckoutAttemptForPayer(result.attempt) },
        };
      }
      return result.reason === 'checkout_attempt_not_found'
        ? { status: 404, body: { reason: result.reason } }
        : { status: 409, body: { reason: result.reason } };
    },
  );
}

/**
 * A message that is no invoice rejects the request; a paid invoice, a blocked bot or an invoice
 * whose earlier attempt is still active conflicts; a missing account, bot or message is not found.
 */
function refuseCheckoutSubmission(
  reason: Extract<
    ReturnType<EmulationSession['checkouts']['submitCheckout']>,
    { readonly submitted: false }
  >['reason'],
): ControlOperationRefusal<typeof submitCheckoutContract> {
  switch (reason) {
    case 'message_not_invoice':
      return { status: 400, body: { reason } };
    case 'account_not_found':
    case 'bot_not_found':
    case 'message_not_found':
      return { status: 404, body: { reason } };
    case 'invoice_already_paid':
    case 'bot_blocked':
    case 'checkout_attempt_active':
      return { status: 409, body: { reason } };
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled checkout submission failure: ${unhandledReason}`);
    }
  }
}

/**
 * Shows a checkout attempt to the account that pays: the invoice as the account confirmed it,
 * without the bot's payload, the bot's explanation of a refusal, and the payment of a completed
 * attempt, apart from the invoice: its receipt and charge identifiers.
 */
function presentCheckoutAttemptForPayer(attempt: CheckoutAttempt) {
  const identity = {
    id: attempt.id,
    chat: { type: 'private' as const, botId: attempt.merchantBotId },
    message_id: attempt.invoiceChatMessageId,
    invoice: toBotApiInvoice(attempt.invoice),
  };
  const { state } = attempt;
  switch (state.status) {
    case 'refused':
      return { ...identity, status: state.status, error_message: state.errorMessage };
    case 'completed': {
      const { receiptChatMessageId, charge } = state.payment;
      return {
        ...identity,
        status: state.status,
        payment: {
          receipt_message_id: receiptChatMessageId,
          telegram_payment_charge_id: charge.telegramPaymentChargeId,
          provider_payment_charge_id: charge.providerPaymentChargeId,
        },
      };
    }
    default:
      return { ...identity, status: state.status };
  }
}
