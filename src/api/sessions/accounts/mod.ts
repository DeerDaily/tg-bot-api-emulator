import { basePath } from 'hono/route';

import { createAccountContract } from '../../contracts/accounts.ts';
import type { ControlOperationResponse } from '../../contracts/operation_contract.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import type { VirtualAccountProfile } from '../../../types/virtual_account.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { registerBlockedBotRoutes } from './blocked_bots.ts';
import { registerCallbackQueryRoutes } from './callback_queries.ts';
import { registerChatActionRoutes } from './chat_actions.ts';
import { registerCheckoutRoutes } from './checkouts.ts';
import { registerConversationReadRoutes } from './conversation_reads.ts';
import { registerInlineQueryRoutes } from './inline_queries.ts';
import { registerMessageDraftRoutes } from './message_drafts.ts';
import { registerMessageReactionRoutes } from './message_reactions.ts';
import { registerMessageRoutes } from './messages.ts';
import { registerPinnedMessageRoutes } from './pinned_messages.ts';
import { registerPollAnswerRoutes } from './poll_answers.ts';
import { registerPollClosureRoutes } from './poll_closures.ts';
import { registerReplyKeyboardPressRoutes } from './reply_keyboard_presses.ts';
import { registerSupergroupAdministrationRoutes } from './supergroup_administration.ts';
import { registerSupergroupMembershipRoutes } from './supergroup_membership.ts';

type AccountCreationResponse = ControlOperationResponse<typeof createAccountContract>;

/**
 * Account-facing routes. Private messages they return are shown as the conversation's bot sees
 * them, whichever participant wrote them. Supergroup messages are shown as the requesting account
 * sees them, which differs from what other members see only in the `file_id` of a file and the
 * legacy `new_chat_member` of a service message.
 */
export function registerAccountRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    createAccountContract,
    ({ body }, session, context) => {
      const result = session.virtualUsers.createAccount({
        first_name: body.first_name,
        ...(body.last_name === undefined ? {} : { last_name: body.last_name }),
        ...(body.username === undefined ? {} : { username: body.username }),
        ...(body.language_code === undefined ? {} : { language_code: body.language_code }),
        has_private_forwards: body.has_private_forwards,
        ...(body.phone_number === undefined ? {} : { phone_number: body.phone_number }),
      });
      if (!result.created) {
        return refuseAccountCreation(result.reason);
      }
      return {
        status: 201,
        headers: {
          Location: `${basePath(context)}/${session.id}/accounts/${result.account.profile.id}`,
        },
        body: { account: presentAccountProfile(result.account.profile) },
      };
    },
  );

  registerMessageRoutes(registrar);
  registerSupergroupMembershipRoutes(registrar);
  registerSupergroupAdministrationRoutes(registrar);
  registerConversationReadRoutes(registrar);
  registerChatActionRoutes(registrar);
  registerMessageDraftRoutes(registrar);
  registerPinnedMessageRoutes(registrar);
  registerBlockedBotRoutes(registrar);
  registerReplyKeyboardPressRoutes(registrar);
  registerCallbackQueryRoutes(registrar);
  registerPollAnswerRoutes(registrar);
  registerPollClosureRoutes(registrar);
  registerMessageReactionRoutes(registrar);
  registerInlineQueryRoutes(registrar);
  registerCheckoutRoutes(registrar);
}

/**
 * A name Telegram's cleanup would change rejects the request; a taken username conflicts with the
 * session's usernames; and a session out of user IDs has no room for the account.
 */
function refuseAccountCreation(
  reason: Extract<
    ReturnType<EmulationSession['virtualUsers']['createAccount']>,
    { readonly created: false }
  >['reason'],
): AccountCreationResponse {
  switch (reason) {
    case 'name_invalid':
      return { status: 400, body: { reason } };
    case 'username_taken':
      return { status: 409, body: { reason } };
    case 'identity_limit_reached':
      return { status: 507, body: { reason } };
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled account creation failure: ${unhandledReason}`);
    }
  }
}

/**
 * An account's profile as the control API shows it, which is how bots see the account, with its
 * fields in the order Bot API objects show them.
 */
function presentAccountProfile(profile: VirtualAccountProfile) {
  return {
    first_name: profile.first_name,
    ...(profile.last_name === undefined ? {} : { last_name: profile.last_name }),
    ...(profile.username === undefined ? {} : { username: profile.username }),
    ...(profile.language_code === undefined ? {} : { language_code: profile.language_code }),
    id: profile.id,
    is_bot: profile.is_bot,
  };
}
