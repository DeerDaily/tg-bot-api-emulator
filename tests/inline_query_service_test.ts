import { assertEquals } from '@std/assert';
import { InlineQueryRepository } from '../src/repositories/inline_query/inline_query.ts';
import {
  type AnswerInlineQueryInput,
  InlineQueryService,
  type SendInlineQueryInput,
  type SpecifiedInlineQueryResult,
} from '../src/services/domain/inline_query.ts';
import { MediaFileService } from '../src/services/domain/media_file.ts';
import { VirtualUserService } from '../src/services/domain/virtual_user.ts';
import { createChatMessagingServices } from './support/chat_messaging_services.ts';
import type { WebFileDownload } from '../src/services/domain/web_file_download.ts';
import { ALL_CHAT_PERMISSIONS } from '../src/types/chat_permissions.ts';
import type { AccountChatAddress } from '../src/types/virtual_chat.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

const SUPERGROUP = {
  kind: 'supergroup',
  id: -1_000_000_000_001,
  title: 'Team',
  chatInstance: '-42',
  hasProtectedContent: false,
  defaultPermissions: ALL_CHAT_PERMISSIONS,
} as const;

Deno.test('InlineQueryService sends queries only to inline bots in chats the account writes to', () => {
  const { virtualUsers, sharedChats, inlineQueries, publishedEvents, account, inlineBot } =
    createInlineQueryFixture();
  const plainBot = createBot(virtualUsers, 'plain_bot', { supports_inline_queries: false });
  const stranger = createAccount(virtualUsers, 'Grace');
  sharedChats.registerSupergroup(SUPERGROUP, account.profile.id);
  const send = (fromAccountId: number, botId: number, chat: AccountChatAddress) =>
    inlineQueries.sendInlineQuery({ fromAccountId, botId, chat, query: 'cats', offset: '' });

  const failures = [
    send(999, inlineBot.profile.id, { type: 'private', botId: inlineBot.profile.id }),
    send(account.profile.id, 999, { type: 'private', botId: inlineBot.profile.id }),
    send(account.profile.id, plainBot.profile.id, { type: 'private', botId: plainBot.profile.id }),
    send(account.profile.id, inlineBot.profile.id, { type: 'private', botId: 999 }),
    send(account.profile.id, inlineBot.profile.id, {
      type: 'supergroup',
      chatId: -1_000_000_000_999,
    }),
    send(stranger.profile.id, inlineBot.profile.id, { type: 'supergroup', chatId: SUPERGROUP.id }),
  ].map((result) => result.sent ? 'sent' : result.reason);
  assertEquals(
    [failures, publishedEvents.length],
    [
      [
        'account_not_found',
        'bot_not_found',
        'inline_mode_disabled',
        'chat_not_found',
        'chat_not_found',
        'not_a_member',
      ],
      0,
    ],
    'Expected every query to be refused unpublished',
  );

  const result = inlineQueries.sendInlineQuery({
    fromAccountId: account.profile.id,
    botId: inlineBot.profile.id,
    chat: { type: 'supergroup', chatId: SUPERGROUP.id },
    query: 'cats',
    offset: '10',
  });
  if (!result.sent) {
    throw new Error(`Expected the query to be sent, received ${result.reason}`);
  }
  const { inlineQuery } = result;
  if (
    inlineQuery.accountId !== account.profile.id || inlineQuery.botId !== inlineBot.profile.id ||
    inlineQuery.query !== 'cats' || inlineQuery.offset !== '10' ||
    inlineQuery.state.status !== 'awaiting_answer'
  ) {
    throw new Error(`Expected an unanswered query, received ${JSON.stringify(inlineQuery)}`);
  }
  const lastEvent = publishedEvents.at(-1);
  if (lastEvent?.type !== 'inline_query_created' || lastEvent.inlineQuery !== inlineQuery) {
    throw new Error('Expected the query to be published for its bot');
  }
});

Deno.test("InlineQueryService checks answers in Telegram's order", () => {
  const { virtualUsers, inlineQueries, inlineBot, sendQuery } = createInlineQueryFixture();
  const otherBot = createBot(virtualUsers, 'other_bot', { supports_inline_queries: true });
  const inlineQuery = sendQuery();
  const answer = (input: Partial<AnswerInlineQueryInput>) =>
    inlineQueries.answerInlineQuery({
      fromBotId: inlineBot.profile.id,
      inlineQueryId: inlineQuery.id,
      results: [article('1')],
      cacheTimeSeconds: 300,
      isPersonal: false,
      nextOffset: '',
      ...input,
    });
  const startButton = (startParameter: string) => ({
    kind: 'start_bot' as const,
    text: 'Sign in',
    startParameter,
  });
  const cases: [string, Partial<AnswerInlineQueryInput>][] = [
    ['start_parameter_empty', { button: startButton('') }],
    ['start_parameter_too_long', { button: startButton('a'.repeat(65)) }],
    ['start_parameter_invalid', { button: startButton('sign in') }],
    ['too_many_results', {
      inlineQueryId: '999',
      results: Array.from({ length: 51 }, (_, index) => article(String(index))),
    }],
    ['text_invalid', { inlineQueryId: '999', results: [article('1', ' ')] }],
    ['message_text_too_long', { results: [article('1', 'a'.repeat(4_097))] }],
    ['query_id_invalid', { inlineQueryId: '999' }],
    ['query_id_invalid', { fromBotId: otherBot.profile.id }],
    ['next_offset_invalid', { nextOffset: 'a'.repeat(65) }],
    ['result_id_empty', { results: [article('')] }],
    ['result_id_invalid', { results: [article('a'.repeat(65))] }],
    ['result_id_duplicate', { results: [article('1'), article('1')] }],
    ['article_title_empty', { results: [{ ...article('1'), title: '' }] }],
    ['callback_data_invalid', {
      results: [{
        ...article('1'),
        inlineKeyboard: [[{ kind: 'callback', text: 'Go', callbackData: 'a'.repeat(65) }]],
      }],
    }],
  ];
  for (const [expectedReason, input] of cases) {
    const result = answer(input);
    if (result.answered || result.reason !== expectedReason) {
      throw new Error(
        `Expected ${expectedReason}, received ${result.answered ? 'an answer' : result.reason}`,
      );
    }
  }

  const answered = answer({
    results: [
      {
        ...article('1', 'Pay with /start'),
        description: 'Opens a menu',
        url: 'https://grammy.dev',
      },
    ],
    cacheTimeSeconds: 0,
    isPersonal: true,
    nextOffset: '10',
    button: startButton('sign-in_1'),
  });
  if (!answered.answered || answered.inlineQuery.state.status !== 'answered') {
    throw new Error('Expected a well-formed answer to be recorded');
  }
  const { answer: recordedAnswer } = answered.inlineQuery.state;
  const [result] = recordedAnswer.results;
  if (
    recordedAnswer.results.length !== 1 || result?.kind !== 'article' ||
    result.title !== 'Result 1' || result.description !== 'Opens a menu' ||
    result.url !== 'https://grammy.dev' || result.messageContent.kind !== 'text' ||
    recordedAnswer.cacheTimeSeconds !== 0 || !recordedAnswer.isPersonal ||
    recordedAnswer.nextOffset !== '10' || recordedAnswer.button?.kind !== 'start_bot'
  ) {
    throw new Error(`Expected the normalized answer, received ${JSON.stringify(recordedAnswer)}`);
  }
  assertEquals(
    result.messageContent.entities,
    [{ type: 'bot_command', offset: 9, length: 6 }],
    'Expected the answer to detect the command in its text',
  );
  const repeatedAnswer = answer({});
  if (repeatedAnswer.answered || repeatedAnswer.reason !== 'query_id_invalid') {
    throw new Error('Expected an answered query to refuse another answer');
  }
});

Deno.test('InlineQueryService lets a result mention any user of the session', () => {
  const { virtualUsers, inlineQueries, account, inlineBot, sendQuery } = createInlineQueryFixture();
  const otherBot = createBot(virtualUsers, 'other_bot', { supports_inline_queries: false });
  const inlineQuery = sendQuery();
  const mentionArticle = (userId: number) => ({
    ...article('1'),
    messageContent: {
      kind: 'text' as const,
      text: 'Hi',
      entities: [{ type: 'text_mention' as const, offset: 0, length: 2, userId }],
    },
  });
  const answer = (results: readonly SpecifiedInlineQueryResult[]) =>
    inlineQueries.answerInlineQuery({
      fromBotId: inlineBot.profile.id,
      inlineQueryId: inlineQuery.id,
      results,
      cacheTimeSeconds: 300,
      isPersonal: false,
      nextOffset: '',
    });

  const unknownUserAnswer = answer([mentionArticle(999)]);
  if (
    unknownUserAnswer.answered || !('textError' in unknownUserAnswer) ||
    unknownUserAnswer.textError !== 'User not found'
  ) {
    throw new Error(
      `Expected a mention of an unknown user to be rejected, received ${
        JSON.stringify(unknownUserAnswer)
      }`,
    );
  }
  const mentionedUserIds = [account.profile.id, otherBot.profile.id];
  const answered = answer(
    mentionedUserIds.map((userId, index) => ({
      ...mentionArticle(userId),
      id: String(index),
    })),
  );
  if (!answered.answered || answered.inlineQuery.state.status !== 'answered') {
    throw new Error(`Expected mentions of session users to be answered`);
  }
  const mentionedEntities = answered.inlineQuery.state.answer.results.map((result) =>
    result.messageContent.kind === 'text' ? result.messageContent.entities : undefined
  );
  const expectedEntities = mentionedUserIds.map((userId) => [
    { type: 'text_mention' as const, offset: 0, length: 2, userId },
  ]);
  assertEquals(mentionedEntities, expectedEntities, 'Expected the mentions to be kept');
});

Deno.test("InlineQueryService sends a chosen result as the account's message through the bot", async () => {
  const {
    virtualUsers,
    files,
    blockedUsers,
    inlineQueries,
    publishedEvents,
    account,
    inlineBot,
    sendQuery,
  } = createInlineQueryFixture();
  const chatBot = createBot(virtualUsers, 'chat_bot', { supports_inline_queries: false });
  const photo = files.addFile({
    type: 'photo',
    content: new Uint8Array([1]),
    imageFormat: 'png',
    width: 1,
    height: 1,
  });
  const inlineQuery = sendQuery({ type: 'private', botId: chatBot.profile.id });
  const choose = (resultId: string, accountId = account.profile.id) =>
    inlineQueries.chooseInlineQueryResult({
      accountId,
      inlineQueryId: inlineQuery.id,
      resultId,
    });
  const unanswered = await choose('1');
  if (unanswered.chosen || unanswered.reason !== 'inline_query_not_answered') {
    throw new Error('Expected an unanswered query to offer no result');
  }
  const answered = inlineQueries.answerInlineQuery({
    fromBotId: inlineBot.profile.id,
    inlineQueryId: inlineQuery.id,
    results: [
      {
        ...article('1'),
        inlineKeyboard: [[{ kind: 'callback', text: 'Like', callbackData: 'like' }]],
      },
      {
        kind: 'photo',
        id: 'photo',
        photo: { source: 'stored', file: photo },
        thumbnailUrl: '',
        title: '',
        description: '',
        messageContent: {
          kind: 'photo',
          photo: { kind: 'stored', file: photo },
          caption: 'A cat',
          hasSpoiler: false,
          showsCaptionAboveMedia: false,
        },
      },
    ],
    cacheTimeSeconds: 300,
    isPersonal: false,
    nextOffset: '',
  });
  if (!answered.answered) {
    throw new Error(`Expected the answer to be recorded, received ${answered.reason}`);
  }

  const failures = [await choose('1', 999), await choose('unknown')].map((result) =>
    result.chosen ? 'chosen' : result.reason
  );
  assertEquals(
    failures,
    ['inline_query_not_found', 'result_not_found'],
    'Expected unknown queries and results to be refused',
  );
  const chosenArticle = await choose('1');
  const chosenPhoto = await choose('photo');
  if (!chosenArticle.chosen || !chosenPhoto.chosen) {
    throw new Error('Expected both results to be sent');
  }
  const { message } = chosenArticle;
  if (
    message.kind !== 'private_message' || message.sender !== 'account' ||
    message.chat.conversation.botId !== chatBot.profile.id ||
    message.viaBot === undefined || message.viaBot.botId !== inlineBot.profile.id ||
    message.content.kind !== 'text' ||
    message.content.text !== 'Result 1' || message.inlineKeyboard?.[0]?.[0]?.text !== 'Like'
  ) {
    throw new Error(
      `Expected the account's message through the bot, received ${JSON.stringify(message)}`,
    );
  }
  if (
    chosenPhoto.message.content.kind !== 'photo' ||
    chosenPhoto.message.content.fileId !== photo.id ||
    chosenPhoto.message.content.caption.text !== 'A cat' ||
    chosenPhoto.message.viaBot === undefined ||
    chosenPhoto.message.viaBot.inlineMessageId === message.viaBot.inlineMessageId
  ) {
    throw new Error('Expected the photo result to be sent as its own inline message');
  }
  const chosenEvent = publishedEvents.at(-3);
  if (
    chosenEvent?.type !== 'inline_query_result_chosen' || chosenEvent.resultId !== '1' ||
    chosenEvent.message !== message || chosenEvent.inlineQuery.id !== inlineQuery.id
  ) {
    throw new Error('Expected the choice to be published after the message it created');
  }

  blockedUsers.block(account.profile.id, chatBot.profile.id);
  const blocked = await choose('1');
  if (blocked.chosen || blocked.reason !== 'bot_blocked') {
    throw new Error("Expected a blocked chat's bot to refuse the result");
  }
});

Deno.test('InlineQueryService sends results to supergroups the inline bot is not a member of', async () => {
  const { sharedChats, inlineQueries, account, inlineBot, sendQuery } = createInlineQueryFixture();
  sharedChats.registerSupergroup(SUPERGROUP, account.profile.id);
  const inlineQuery = sendQuery({ type: 'supergroup', chatId: SUPERGROUP.id });
  inlineQueries.answerInlineQuery({
    fromBotId: inlineBot.profile.id,
    inlineQueryId: inlineQuery.id,
    results: [article('1')],
    cacheTimeSeconds: 300,
    isPersonal: false,
    nextOffset: '',
  });

  const chosen = await inlineQueries.chooseInlineQueryResult({
    accountId: account.profile.id,
    inlineQueryId: inlineQuery.id,
    resultId: '1',
  });
  if (
    !chosen.chosen || chosen.message.kind !== 'supergroup_message' ||
    chosen.message.sender.kind !== 'account' ||
    chosen.message.viaBot?.botId !== inlineBot.profile.id
  ) {
    throw new Error('Expected the result to be sent to the supergroup through the bot');
  }

  sharedChats.removeChatMember(SUPERGROUP.id, account.profile.id, { status: 'left' });
  const departed = await inlineQueries.chooseInlineQueryResult({
    accountId: account.profile.id,
    inlineQueryId: inlineQuery.id,
    resultId: '1',
  });
  if (departed.chosen || departed.reason !== 'not_a_member') {
    throw new Error('Expected an account that left to be unable to send the result');
  }
});

Deno.test('InlineQueryService downloads media named by URL each time a result is sent', async () => {
  const {
    files,
    webResources,
    downloadedUrls,
    storedUploads,
    blockedUsers,
    inlineQueries,
    publishedEvents,
    account,
    inlineBot,
    sendQuery,
  } = createInlineQueryFixture();
  const serve = (url: string, mediaType: string, content: Uint8Array<ArrayBuffer>) =>
    webResources.set(url, { downloaded: true, content, mediaType });
  serve('https://example.com/cat.jpg', 'image/jpeg', jpegImage(4, 3));
  serve('https://example.com/dog.png', 'image/jpeg', new Uint8Array([1, 2, 3]));
  // A readable image that is not a JPEG, whatever type it is served as.
  const gifImage = new Uint8Array(13);
  gifImage.set(new TextEncoder().encode('GIF89a'));
  gifImage.set([4, 0, 3, 0], 6);
  serve('https://example.com/cat.gif', 'image/jpeg', gifImage);
  serve('https://example.com/cats.pdf', 'application/pdf', new Uint8Array([1, 2]));
  serve('https://example.com/cats.zip', 'application/x-zip', new Uint8Array([1, 2]));
  const webPhoto = (
    id: string,
    url: string,
    overrides: Partial<Extract<SpecifiedInlineQueryResult, { readonly kind: 'photo' }>> = {},
  ): SpecifiedInlineQueryResult => ({
    kind: 'photo',
    id,
    photo: { source: 'web', url },
    thumbnailUrl: 'https://example.com/thumbnail.jpg',
    title: '',
    description: '',
    messageContent: {
      kind: 'web_photo',
      url,
      caption: 'A /cat',
      showsCaptionAboveMedia: true,
    },
    ...overrides,
  });
  const webDocument = (id: string, url: string): SpecifiedInlineQueryResult => ({
    kind: 'document',
    id,
    document: { source: 'web', url },
    thumbnailUrl: '',
    title: 'Cats',
    description: '',
    messageContent: { kind: 'web_document', url, caption: '' },
  });
  const inlineQuery = sendQuery();
  const answer = (results: readonly SpecifiedInlineQueryResult[]) =>
    inlineQueries.answerInlineQuery({
      fromBotId: inlineBot.profile.id,
      inlineQueryId: inlineQuery.id,
      results,
      cacheTimeSeconds: 300,
      isPersonal: false,
      nextOffset: '',
    });

  const refusals = [
    answer([webPhoto('1', 'ftp://example.com/cat.jpg')]),
    answer([webDocument('1', 'ftp://example.com/cats.pdf')]),
    answer([webPhoto('1', 'https://example.com/cat.jpg', { thumbnailUrl: '' })]),
    answer([webPhoto('1', 'https://example.com/cat.jpg', {
      messageContent: {
        kind: 'web_photo',
        url: 'https://example.com/cat.jpg',
        caption: 'a'.repeat(1_025),
        showsCaptionAboveMedia: false,
      },
    })]),
  ].map((result) => result.answered ? 'answered' : result.reason);
  assertEquals(refusals, [
    'web_document_url_invalid',
    'web_document_url_invalid',
    'photo_thumbnail_url_empty',
    'caption_too_long',
  ], "Expected Telegram's checks of media named by URL");

  const answered = answer([
    webPhoto('photo', 'https://example.com/cat.jpg'),
    webDocument('document', 'https://example.com/cats.pdf'),
    webPhoto('text', 'https://example.com/unserved.jpg', {
      messageContent: { kind: 'text', text: 'Cats' },
    }),
    webPhoto('unserved', 'https://example.com/unserved.jpg'),
    webPhoto('unreadable', 'https://example.com/dog.png'),
    webPhoto('not-jpeg', 'https://example.com/cat.gif'),
    webDocument('mistyped', 'https://example.com/cats.zip'),
  ]);
  if (!answered.answered || answered.inlineQuery.state.status !== 'answered') {
    throw new Error('Expected the answer naming media by URL to be recorded');
  }
  const [recordedPhoto] = answered.inlineQuery.state.answer.results;
  if (
    recordedPhoto.kind !== 'photo' || recordedPhoto.file.source !== 'web' ||
    recordedPhoto.messageContent.kind !== 'web_photo' ||
    downloadedUrls.length !== 0
  ) {
    throw new Error(
      `Expected the answer to keep the URL undownloaded, received ${JSON.stringify(recordedPhoto)}`,
    );
  }
  assertEquals(
    recordedPhoto.messageContent.caption.entities,
    [{ type: 'bot_command', offset: 2, length: 4 }],
    "Expected the answer to detect the command in the photo's caption",
  );

  const choose = (resultId: string) =>
    inlineQueries.chooseInlineQueryResult({
      accountId: account.profile.id,
      inlineQueryId: inlineQuery.id,
      resultId,
    });
  const [firstPhoto, secondPhoto, document, text] = [
    await choose('photo'),
    await choose('photo'),
    await choose('document'),
    await choose('text'),
  ].map((result) => {
    if (!result.chosen) {
      throw new Error(`Expected the result to be sent, received ${result.reason}`);
    }
    return result.message.content;
  });
  const firstPhotoFile = firstPhoto.kind === 'photo' ? files.getFile(firstPhoto.fileId) : undefined;
  const documentFile = document.kind === 'document' ? files.getFile(document.fileId) : undefined;
  if (
    firstPhoto.kind !== 'photo' || secondPhoto.kind !== 'photo' ||
    firstPhoto.fileId === secondPhoto.fileId || firstPhotoFile?.type !== 'photo' ||
    firstPhotoFile.width !== 4 || firstPhoto.caption.text !== 'A /cat' ||
    !firstPhoto.showsCaptionAboveMedia || firstPhoto.hasSpoiler ||
    documentFile?.type !== 'document' || documentFile.fileName !== 'cats.pdf' ||
    documentFile.mimeType !== 'application/pdf' || text.kind !== 'text'
  ) {
    throw new Error(
      `Expected each sending to download its media anew, received ${
        JSON.stringify([firstPhoto, secondPhoto, documentFile, text, downloadedUrls])
      }`,
    );
  }
  assertEquals(
    downloadedUrls,
    ['https://example.com/cat.jpg', 'https://example.com/cat.jpg', 'https://example.com/cats.pdf'],
    'Expected each sending to download its media anew',
  );

  const publishedEventCount = publishedEvents.length;
  const storedUploadCount = storedUploads.length;
  const downloadCount = downloadedUrls.length;
  const failures = [
    await choose('unserved'),
    await choose('unreadable'),
    await choose('not-jpeg'),
    await choose('mistyped'),
  ].map((result) => result.chosen ? 'chosen' : result.reason);
  // A download that the chat then refuses is not stored either.
  blockedUsers.block(account.profile.id, inlineBot.profile.id);
  const blocked = await choose('photo');
  assertEquals(
    [
      [...failures, blocked.chosen ? 'chosen' : blocked.reason],
      publishedEvents.length - publishedEventCount,
      storedUploads.length - storedUploadCount,
      downloadedUrls.length - downloadCount,
    ],
    [
      [
        'web_media_unavailable',
        'web_media_invalid',
        'web_media_invalid',
        'web_media_invalid',
        'bot_blocked',
      ],
      0,
      0,
      5,
    ],
    'Expected refused results to store and publish nothing',
  );
});

function article(
  id: string,
  text = `Result ${id}`,
): Extract<SpecifiedInlineQueryResult, { readonly kind: 'article' }> {
  return {
    kind: 'article',
    id,
    title: `Result ${id}`,
    description: '',
    url: '',
    messageContent: { kind: 'text', text },
  };
}

function createInlineQueryFixture() {
  const services = createChatMessagingServices();
  const { virtualUsers, accounts, bots, sharedChats, files, messageSending, transactions } =
    services;
  // What the emulated web serves at each URL, as `formatHttpUrl` spells it; other URLs fail.
  const webResources = new Map<string, WebFileDownload>();
  const downloadedUrls: string[] = [];
  const mediaFiles = new MediaFileService({
    files,
    uploadProfile: 'cloud',
    webFiles: {
      download: (url) => {
        downloadedUrls.push(url);
        return Promise.resolve(
          webResources.get(url) ?? { downloaded: false, reason: 'content_unavailable' },
        );
      },
    },
  });
  const inlineQueries = new InlineQueryService({
    accounts,
    bots,
    sharedChats,
    messageSending,
    inlineQueries: new InlineQueryRepository(),
    webMediaFiles: mediaFiles,
    transactions: {
      ...transactions,
      execute: (command) => ({ executed: true, result: command() }),
    },
  });
  const account = createAccount(virtualUsers, 'Ada');
  const inlineBot = createBot(virtualUsers, 'inline_bot', { supports_inline_queries: true });

  const sendQuery = (
    chat: AccountChatAddress = { type: 'private', botId: inlineBot.profile.id },
  ) => {
    const result = inlineQueries.sendInlineQuery({
      fromAccountId: account.profile.id,
      botId: inlineBot.profile.id,
      chat,
      query: 'cats',
      offset: '',
    });
    if (!result.sent) {
      throw new Error(`Expected the fixture query to be sent, received ${result.reason}`);
    }
    return result.inlineQuery;
  };

  /** Sends Ada's query for `cats` to the inline bot in its private chat, unless told otherwise. */
  const send = (input: Partial<SendInlineQueryInput>) => {
    const result = inlineQueries.sendInlineQuery({
      fromAccountId: account.profile.id,
      botId: inlineBot.profile.id,
      chat: { type: 'private', botId: inlineBot.profile.id },
      query: 'cats',
      offset: '',
      ...input,
    });
    if (!result.sent) {
      throw new Error(`Expected the query to be sent, received ${result.reason}`);
    }
    return result.inlineQuery;
  };
  /** Answers a query with one article, cached for 300 seconds and not personal, unless told otherwise. */
  const answer = (inlineQueryId: string, input: Partial<AnswerInlineQueryInput>) => {
    const result = inlineQueries.answerInlineQuery({
      fromBotId: inlineBot.profile.id,
      inlineQueryId,
      results: [article('1')],
      cacheTimeSeconds: 300,
      isPersonal: false,
      nextOffset: '',
      ...input,
    });
    if (!result.answered) {
      throw new Error(`Expected the answer to be recorded, received ${result.reason}`);
    }
  };

  return {
    ...services,
    webResources,
    downloadedUrls,
    inlineQueries,
    account,
    inlineBot,
    sendQuery,
    send,
    answer,
  };
}

function createAccount(virtualUsers: VirtualUserService, firstName: string) {
  return createVirtualAccount(virtualUsers, { first_name: firstName });
}

function createBot(
  virtualUsers: VirtualUserService,
  username: string,
  { supports_inline_queries }: { readonly supports_inline_queries: boolean },
) {
  return createVirtualBot(virtualUsers, {
    first_name: 'Test Bot',
    username,
    supports_inline_queries,
  });
}

/** A JPEG image of only a frame header, which is all the emulator reads of it. */
function jpegImage(width: number, height: number): Uint8Array<ArrayBuffer> {
  const image = new Uint8Array(21);
  const view = new DataView(image.buffer);
  view.setUint16(0, 0xffd8);
  view.setUint16(2, 0xffc0);
  view.setUint16(4, 17);
  view.setUint8(6, 8);
  view.setUint16(7, height);
  view.setUint16(9, width);
  return image;
}
