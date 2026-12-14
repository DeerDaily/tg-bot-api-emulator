/**
 * A session composed as the server composes it, through `buildSessionServices()`, with the seams
 * that tests of Bot API commands need: calling a method as a bot does, a webhook reply whose body
 * arrives only when released, a recorder that fails after a command has staged its changes, and
 * reads that record nothing.
 */
import {
  type BotApiCallContext,
  type BotApiCallOutcome,
  type BotApiMethod,
  SESSION_ENDED,
} from '../../src/api/sessions/bot_api/method_call.ts';
import { findBotApiMethod } from '../../src/api/sessions/bot_api/method_catalogue.ts';
import { callBotApiMethod } from '../../src/api/sessions/bot_api/method_invocation.ts';
import { runWebhookReply } from '../../src/api/sessions/bot_api/webhook_reply.ts';
import type { BotApiCallAnswer } from '../../src/types/bot_activity.ts';
import type { BotApiSupergroupMessage } from '../../src/types/bot_api.ts';
import {
  grantSupergroupAdministratorRights,
  type SupergroupAdministratorRight,
} from '../../src/types/chat_membership.ts';
import type { VirtualBotProfile } from '../../src/types/virtual_bot.ts';
import type { ChatMessage } from '../../src/types/virtual_message.ts';
import { buildSessionServices, type SessionServicesOptions } from './session_services.ts';
import { createVirtualAccount, createVirtualBot } from './virtual_users.ts';

/** The error a failing recorder throws. */
export const FAILED_RECORDING_MESSAGE = 'The recording failed';

/** The error a failing message or membership view throws. */
export const FAILED_VIEW_MESSAGE = 'The view failed';

/** A webhook's response naming a method, whose body arrives only once the test releases it. */
class HeldWebhookReply {
  readonly response: Response;
  readonly #body: Uint8Array;
  #controller: ReadableStreamDefaultController<Uint8Array> | undefined;

  constructor(parameters: Readonly<Record<string, string>>) {
    this.#body = new TextEncoder().encode(JSON.stringify(parameters));
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.#controller = controller;
      },
    });
    this.response = new Response(stream, { headers: { 'Content-Type': 'application/json' } });
  }

  release(): void {
    this.#controller?.enqueue(this.#body);
    this.#controller?.close();
  }
}

/**
 * A fresh session, named for the test that uses it and built with `options`, with helpers to drive
 * and read it. Disposing of it, as `using` does, ends the session.
 */
export function createBotApiCommandSession(
  id: string,
  options: Omit<SessionServicesOptions, 'id'> = {},
) {
  const session = buildSessionServices({ ...options, id });
  const restores: Array<() => void> = [];
  const registerRestore = (restore: () => void): () => void => {
    let restored = false;
    const undo = () => {
      if (restored) return;
      restored = true;
      restore();
    };
    restores.push(undo);
    return undo;
  };
  const callContext = (bot: VirtualBotProfile): BotApiCallContext => ({
    session,
    bot,
    signal: session.lifetime.endSignal,
    via: 'http',
  });

  /** Calls a method as the bot does over HTTP, and returns its outcome, whatever it is. */
  const callMethod = async (
    bot: VirtualBotProfile,
    methodName: string,
    parameters: Readonly<Record<string, string>>,
  ) => {
    const method = findBotApiMethod(methodName);
    if (method === undefined) {
      throw new Error(`Expected ${methodName} to be implemented`);
    }
    return await callBotApiMethod(callContext(bot), {
      method,
      requestedMethodName: methodName,
      parameters,
      uploadedFiles: new Map(),
    });
  };

  return {
    session,
    createAccount: (firstName: string) =>
      createVirtualAccount(session.virtualUsers, { first_name: firstName }).profile.id,
    /** Creates a bot that reads every message of its supergroups. */
    createBot: (username: string) =>
      createVirtualBot(session.virtualUsers, {
        first_name: username,
        username,
        can_read_all_group_messages: true,
      }).profile,
    callMethod,
    /** Calls a method that must succeed, and returns its result. */
    callMethodExpectingResult: async (
      bot: VirtualBotProfile,
      methodName: string,
      parameters: Readonly<Record<string, string>>,
    ): Promise<unknown> => {
      const outcome = await callMethod(bot, methodName, parameters);
      if (!outcome.answered || !outcome.answer.body.ok) {
        throw new Error(`Expected ${methodName} to succeed: ${JSON.stringify(outcome)}`);
      }
      return outcome.answer.body.result;
    },
    /**
     * Runs the bot's webhook reply once the test releases its body, which names `method` and its
     * parameters; until then the HTTP body has not finished arriving.
     */
    holdWebhookReply: (bot: VirtualBotProfile, parameters: Readonly<Record<string, string>>) => {
      const reply = new HeldWebhookReply(parameters);
      const replying = runWebhookReply(
        { ...callContext(bot), via: 'webhook_reply' },
        reply.response,
      );
      return {
        release: async () => {
          reply.release();
          await replying;
        },
      };
    },
    /**
     * Runs a command method's real `prepare` step through `callBotApiMethod` and pauses strictly
     * after `prepare` returns a `{ kind: 'command' }` preparation, before the commit transaction
     * runs. Throws immediately if the method never reaches the command stage.
     */
    prepareAndPauseCommand: async (
      bot: VirtualBotProfile,
      methodName: string,
      parameters: Readonly<Record<string, string>>,
    ): Promise<{ readonly commit: () => Promise<BotApiCallOutcome> }> => {
      const method = findBotApiMethod(methodName);
      if (method === undefined || !('prepare' in method)) {
        throw new Error(`Expected ${methodName} to be a command method`);
      }
      const prepared = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      const wrappedMethod: BotApiMethod = {
        ...method,
        prepare: async (ctx, params, files) => {
          const result = await method.prepare(ctx, params, files);
          if (result === SESSION_ENDED || result.kind !== 'command') {
            prepared.reject(
              new Error(
                `Expected ${methodName} to reach the command stage, got ${
                  result === SESSION_ENDED ? 'SESSION_ENDED' : JSON.stringify(result.answer)
                }`,
              ),
            );
            return result;
          }
          prepared.resolve();
          await gate.promise;
          return result;
        },
      };
      const outcomePromise = callBotApiMethod(callContext(bot), {
        method: wrappedMethod,
        requestedMethodName: methodName,
        parameters,
        uploadedFiles: new Map(),
      });
      // Race against early completion (e.g. ended session, queued answer, or error) so bypassing
      // `prepare` fails loudly instead of hanging.
      await Promise.race([
        prepared.promise,
        outcomePromise.then((outcome) => {
          throw new Error(
            `Expected ${methodName} to pause after prepare, but it finished early with ${
              JSON.stringify(outcome)
            }`,
          );
        }),
      ]);
      return {
        commit: async () => {
          gate.resolve();
          return await outcomePromise;
        },
      };
    },
    /**
     * Makes recording each Bot API call fail until the returned function is called. A call's record
     * is the last write of its transaction, so a call then fails after its command staged every
     * change it makes. By default, requires `call.answer.ok === true` so a test with invalid inputs
     * cannot pass by failing on an error answer; pass `{ allowErrorAnswer: true }` for tests that
     * intentionally roll back a queued error answer.
     */
    failCallRecording: (
      { allowErrorAnswer = false }: { readonly allowErrorAnswer?: boolean } = {},
    ): () => void => {
      const { botActivity } = session;
      const recordBotApiCall = botActivity.recordBotApiCall.bind(botActivity);
      botActivity.recordBotApiCall = (call) => {
        if (!allowErrorAnswer && !call.answer.ok) {
          throw new Error(
            `Expected ${call.method} to succeed before injecting recording failure, got ${
              JSON.stringify(call.answer)
            }`,
          );
        }
        throw new Error(FAILED_RECORDING_MESSAGE);
      };
      return registerRestore(() => {
        botActivity.recordBotApiCall = recordBotApiCall;
      });
    },
    /**
     * Makes the session's views of supergroup messages fail for `observerId` at its
     * `failingViewNumber`th view, counted from 1, and optionally reports each successful view.
     * Restores automatically on disposal or when the returned function is called.
     */
    failSupergroupViewsFor: (
      observerId: number,
      {
        failingViewNumber = 1,
        onView,
      }: {
        readonly failingViewNumber?: number;
        readonly onView?: (viewerId: number, view: BotApiSupergroupMessage) => void;
      } = {},
    ): () => void => {
      const views = session.botMessageViews;
      const viewSupergroupMessage = views.viewSupergroupMessage.bind(views);
      let observerViewCount = 0;
      views.viewSupergroupMessage = (message, viewerId) => {
        if (viewerId === observerId && ++observerViewCount === failingViewNumber) {
          throw new Error(FAILED_VIEW_MESSAGE);
        }
        const view = viewSupergroupMessage(message, viewerId);
        onView?.(viewerId, view);
        return view;
      };
      return registerRestore(() => {
        views.viewSupergroupMessage = viewSupergroupMessage;
      });
    },
    /**
     * Makes the session's views of chat member changes fail for `observerId`, restoring
     * automatically on disposal or when the returned function is called.
     */
    failChatMemberViewsFor: (observerId: number): () => void => {
      const views = session.botMessageViews;
      const viewChatMemberChange = views.viewChatMemberChange.bind(views);
      views.viewChatMemberChange = (event, viewerId) => {
        if (viewerId === observerId) {
          throw new Error(FAILED_VIEW_MESSAGE);
        }
        return viewChatMemberChange(event, viewerId);
      };
      return registerRestore(() => {
        views.viewChatMemberChange = viewChatMemberChange;
      });
    },
    /** The answer of the last call the session recorded, or `null` when it recorded none. */
    lastRecordedAnswer: async (): Promise<BotApiCallAnswer | null> => {
      const reading = await session.botActivity.readEntries({
        after: session.botActivity.getHeadPosition() - 1,
        filter: { kind: 'bot_api_call' },
        limit: 1,
        waitMilliseconds: 0,
      });
      const [entry] = reading.read ? reading.entries : [];
      return entry?.kind === 'bot_api_call' ? entry.answer : null;
    },
    /** How many updates wait for each bot, as `getWebhookInfo` reports them. */
    countPendingUpdates: (bots: readonly VirtualBotProfile[]) =>
      bots.map((bot) => session.botUpdateConsumers.getWebhookInfo(bot.id).pending_update_count),
    [Symbol.dispose]: () => {
      for (let index = restores.length - 1; index >= 0; index -= 1) {
        restores[index]();
      }
      session[Symbol.dispose]();
    },
  };
}

/**
 * Creates a session holding Ada's supergroup "Team" with Alpha and Beta as members, optional
 * promotions, and helpers shared across supergroup transaction tests.
 */
export function createSupergroupCommandFixture(
  id: string,
  options: {
    readonly alphaRights?: readonly SupergroupAdministratorRight[];
    readonly betaRights?: readonly SupergroupAdministratorRight[];
    readonly sendInitialMessages?: boolean;
  } = {},
) {
  const harness = createBotApiCommandSession(id);
  const { session } = harness;
  const adaId = harness.createAccount('Ada');
  const alpha = harness.createBot('alpha_bot');
  const beta = harness.createBot('beta_bot');
  const creation = session.sharedChatAdministration.createSupergroup({
    title: 'Team',
    creatorAccountId: adaId,
  });
  if (!creation.created) {
    throw new Error(`Expected the supergroup to be created: ${creation.reason}`);
  }
  const chatId = creation.supergroup.id;
  for (const bot of [alpha, beta]) {
    session.sharedChatAdministration.addChatMember({
      actorAccountId: adaId,
      chatId,
      memberId: bot.id,
    });
  }
  const promote = (bot: VirtualBotProfile, rights: readonly SupergroupAdministratorRight[]) => {
    const promotion = session.sharedChatAdministration.promoteChatMember({
      actorAccountId: adaId,
      chatId,
      memberId: bot.id,
      rights: grantSupergroupAdministratorRights(rights),
    });
    if (!promotion.promoted) {
      throw new Error(`Expected ${bot.username} to be promoted: ${promotion.reason}`);
    }
  };
  if (options.alphaRights !== undefined) promote(alpha, options.alphaRights);
  if (options.betaRights !== undefined) promote(beta, options.betaRights);
  const chatMessageIdOf = (message: ChatMessage) =>
    session.botMessageViews.viewMessageForBot(message, alpha.id).message_id;

  let adaMessageId = 0;
  let alphaMessageId = 0;
  if (options.sendInitialMessages) {
    const adaSending = session.messageSending.sendAccountSupergroupMessage({
      fromAccountId: adaId,
      chat: { type: 'supergroup', chatId },
      content: { kind: 'text', text: 'Hello' },
    });
    const alphaSending = session.messageSending.sendChatMessage({
      fromBotId: alpha.id,
      chat: { type: 'supergroup', chatId },
      content: { kind: 'text', text: 'Hi' },
    });
    if (!adaSending.sent || !alphaSending.sent) {
      throw new Error('Expected both initial messages to be sent');
    }
    adaMessageId = chatMessageIdOf(adaSending.message);
    alphaMessageId = chatMessageIdOf(alphaSending.message);
  }

  return {
    ...harness,
    adaId,
    alpha,
    beta,
    chatId,
    adaMessageId,
    alphaMessageId,
    promote,
    promoteAlpha: (rights: readonly SupergroupAdministratorRight[]) => promote(alpha, rights),
  };
}
