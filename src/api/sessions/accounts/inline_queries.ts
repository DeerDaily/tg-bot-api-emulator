import { viewPrivateChatMessageForBot } from './chat_message_view.ts';
import { basePath } from 'hono/route';

import {
  chooseInlineQueryResultContract,
  getInlineQueryContract,
  sendInlineQueryContract,
} from '../../contracts/inline_queries.ts';
import type {
  ControlOperationRefusal,
  DecodedControlRequest,
} from '../../contracts/operation_contract.ts';
import { toBotApiLocation } from '../../../types/bot_api.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import { createGeoLocation, type GeoLocation } from '../../../types/geo_location.ts';
import type {
  InlineQuery,
  InlineQueryResult,
  InlineQueryResultsButton,
} from '../../../types/inline_query.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';

type SendInlineQueryBody = DecodedControlRequest<typeof sendInlineQueryContract>['body'];

/**
 * Routes through which an account sends inline queries to inline bots, reads them with the bot's
 * answer, and sends a result it chooses.
 */
export function registerInlineQueryRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    sendInlineQueryContract,
    ({ params: { accountId }, body }, session, context) => {
      const result = session.inlineQueries.sendInlineQuery({
        fromAccountId: accountId,
        botId: body.bot_id,
        chat: body.chat,
        query: body.query,
        offset: body.offset,
        ...(body.location === undefined ? {} : { userLocation: toGeoLocation(body.location) }),
      });
      if (!result.sent) {
        return refuseInlineQuerySending(result.reason);
      }
      return {
        status: 201,
        headers: {
          Location: `${
            basePath(context)
          }/${session.id}/accounts/${accountId}/inline-queries/${result.inlineQuery.id}`,
        },
        body: { inline_query: presentInlineQueryForAccount(result.inlineQuery) },
      };
    },
  );

  registrar.registerRead(
    getInlineQueryContract,
    ({ params: { accountId, inlineQueryId } }, session) => {
      const inlineQuery = session.inlineQueries.getAccountInlineQuery({
        accountId,
        inlineQueryId,
      });
      return inlineQuery === undefined
        ? { status: 404, body: { reason: 'inline_query_not_found' } }
        : { status: 200, body: { inline_query: presentInlineQueryForAccount(inlineQuery) } };
    },
  );

  registrar.registerPreparedAction(chooseInlineQueryResultContract, {
    prepare: async (
      { params: { accountId, inlineQueryId }, body: { result_id } },
      session,
      _context,
      signal,
    ) => ({
      accountId,
      choice: await session.inlineQueries.prepareInlineQueryResultChoice({
        accountId,
        inlineQueryId,
        resultId: result_id,
        signal,
      }),
    }),
    execute: ({ accountId, choice }, { inlineQueries, botMessageViews }) => {
      const result = inlineQueries.commitInlineQueryResultChoice(choice);
      if (!result.chosen) {
        return refuseInlineQueryResultChoice(result.reason);
      }
      const { message } = result;
      return message.kind === 'supergroup_message'
        ? {
          status: 201,
          body: { message: botMessageViews.viewSupergroupMessage(message, accountId) },
        }
        : {
          status: 201,
          body: { message: viewPrivateChatMessageForBot(botMessageViews, message) },
        };
    },
  });
}

/**
 * The location an account shares, from the coordinates and accuracy its client reports; an
 * accuracy left out is unknown.
 */
function toGeoLocation(
  { latitude, longitude, horizontal_accuracy }: NonNullable<SendInlineQueryBody['location']>,
): GeoLocation {
  return createGeoLocation(latitude, longitude, horizontal_accuracy ?? 0);
}

/**
 * A supergroup the account is not a member of is forbidden; a bot without inline mode, or one
 * that does not ask for the account's location while the request shares it, conflicts with the
 * query; a missing account, bot, or chat is not found.
 */
function refuseInlineQuerySending(
  reason: Extract<
    ReturnType<EmulationSession['inlineQueries']['sendInlineQuery']>,
    { readonly sent: false }
  >['reason'],
): ControlOperationRefusal<typeof sendInlineQueryContract> {
  switch (reason) {
    case 'not_a_member':
      return { status: 403, body: { reason } };
    case 'inline_mode_disabled':
    case 'inline_location_not_requested':
      return { status: 409, body: { reason } };
    case 'account_not_found':
    case 'bot_not_found':
    case 'chat_not_found':
      return { status: 404, body: { reason } };
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled inline query send failure: ${unhandledReason}`);
    }
  }
}

/**
 * A missing query is not found; a result the answer does not hold rejects the request; an account
 * no longer a member of the supergroup, or one that may not use inline bots or send the result's
 * content there, is forbidden; a query without an answer, or a bot the account blocks, conflicts
 * with sending it; and media the result names by URL that the emulated web does not serve fails as
 * a bad gateway, while media it serves that is not of the result's kind cannot be processed.
 */
function refuseInlineQueryResultChoice(
  reason: Extract<
    ReturnType<EmulationSession['inlineQueries']['commitInlineQueryResultChoice']>,
    { readonly chosen: false }
  >['reason'],
): ControlOperationRefusal<typeof chooseInlineQueryResultContract> {
  switch (reason) {
    case 'inline_query_not_found':
      return { status: 404, body: { reason } };
    case 'result_not_found':
      return { status: 400, body: { reason } };
    case 'not_a_member':
    case 'inline_bots_not_permitted':
    case 'send_permission_missing':
      return { status: 403, body: { reason } };
    case 'inline_query_not_answered':
    case 'bot_blocked':
      return { status: 409, body: { reason } };
    case 'web_media_invalid':
      return { status: 422, body: { reason } };
    case 'web_media_unavailable':
      return { status: 502, body: { reason } };
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled inline query result choice failure: ${unhandledReason}`);
    }
  }
}

/** Shows an inline query to the account that sent it, with the bot's answer once given. */
function presentInlineQueryForAccount(
  { id, botId, chat, query, offset, userLocation, state }: InlineQuery,
) {
  return {
    id,
    bot_id: botId,
    chat,
    query,
    offset,
    ...(userLocation === undefined ? {} : { location: toBotApiLocation(userLocation) }),
    status: state.status,
    answer: state.status !== 'answered' ? null : {
      results: state.answer.results.map(presentInlineQueryResultForAccount),
      cache_time: state.answer.cacheTimeSeconds,
      is_personal: state.answer.isPersonal,
      next_offset: state.answer.nextOffset,
      ...(state.answer.button === undefined
        ? {}
        : { button: presentInlineQueryResultsButton(state.answer.button) }),
    },
  };
}

/**
 * Shows a result as the account's client lists it, by its type, identifier, and texts. What
 * sending it writes shows in the sent message.
 */
function presentInlineQueryResultForAccount(result: InlineQueryResult) {
  return {
    type: result.kind,
    id: result.id,
    ...(result.title === undefined ? {} : { title: result.title }),
    // A voice note result has no description.
    ...('description' in result && result.description !== undefined
      ? { description: result.description }
      : {}),
    ...(result.kind === 'article' && result.url !== undefined ? { url: result.url } : {}),
  };
}

/** Shows the button above the results as the Bot API specifies it. */
function presentInlineQueryResultsButton(button: InlineQueryResultsButton) {
  return button.kind === 'start_bot'
    ? { text: button.text, start_parameter: button.startParameter }
    : { text: button.text, web_app: { url: button.url } };
}
