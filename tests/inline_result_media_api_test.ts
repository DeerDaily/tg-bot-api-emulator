import { assertEquals } from '@std/assert';
import { assertEqualsInFieldOrder } from './support/field_order_assertion.ts';
import { createChatApiFixture } from './support/http_fixtures.ts';
import { type EmulationApi, requestJson } from './support/emulation_api.ts';

interface TestPhotoSize {
  readonly file_id: string;
  readonly file_unique_id: string;
  readonly width: number;
  readonly height: number;
}

interface TestMessage {
  readonly message_id: number;
  readonly from?: { readonly id: number };
  readonly text?: string;
  readonly photo?: readonly TestPhotoSize[];
  readonly document?: {
    readonly file_id: string;
    readonly file_unique_id: string;
    readonly file_name?: string;
    readonly mime_type?: string;
  };
  readonly video?: {
    readonly file_id: string;
    readonly duration: number;
    readonly width: number;
    readonly height: number;
    readonly file_name?: string;
    readonly mime_type?: string;
  };
  readonly voice?: {
    readonly file_id: string;
    readonly duration: number;
    readonly mime_type?: string;
  };
  readonly rich_message?: {
    readonly blocks: ReadonlyArray<{
      readonly type: string;
      readonly photo?: readonly TestPhotoSize[];
      readonly document?: { readonly file_name?: string; readonly mime_type?: string };
    }>;
  };
  readonly caption?: string;
  readonly show_caption_above_media?: boolean;
  readonly via_bot?: { readonly id: number; readonly username?: string };
  readonly reply_markup?: unknown;
}

interface TestInlineQuery {
  readonly id: string;
  readonly status: string;
  readonly answer: { readonly results: readonly Record<string, unknown>[] } | null;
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

const CAT_PHOTO_URL = 'https://cdn.example.com/cat.jpg';
const CATS_PDF_URL = 'https://cdn.example.com/docs/cats.pdf';
const CAT_VIDEO_URL = 'https://cdn.example.com/clips/purring.mp4';
const CAT_VOICE_URL = 'https://cdn.example.com/voice/meow.ogg';
const THUMBNAIL_URL = 'https://cdn.example.com/cat-thumbnail.jpg';

/**
 * Creates a session where Ada owns a supergroup with Grace and has started a private chat with
 * the inline bot, which receives chosen results, and the emulated web serves a JPEG photo and a
 * PDF document.
 */
async function createInlineMediaFixture() {
  const base = await createChatApiFixture({
    bot: {
      first_name: 'Media Bot',
      username: 'media_bot',
      supports_inline_queries: true,
      receives_chosen_inline_results: true,
    },
    otherBot: {
      first_name: 'Media Bot',
      username: 'other_media_bot',
      supports_inline_queries: true,
      receives_chosen_inline_results: true,
    },
    addBotToSupergroup: false,
    webResources: [
      { url: CAT_PHOTO_URL, content_type: 'image/jpeg', content: jpegImage(640, 480) },
      {
        url: CATS_PDF_URL,
        content_type: 'application/pdf',
        content: new TextEncoder().encode('%PDF-1.7'),
      },
      // The emulator inspects no video or voice content.
      { url: CAT_VIDEO_URL, content_type: 'video/mp4', content: new Uint8Array([0, 0, 0, 24]) },
      { url: CAT_VOICE_URL, content_type: 'audio/ogg', content: new TextEncoder().encode('OggS') },
    ],
  });
  const { api, accountPath, bot, privateChat, supergroupChat, readUpdates } = base;
  const callBot = (
    botApiPath: string,
    method: string,
    parameters: Record<string, unknown>,
  ) =>
    requestJson<{ ok: boolean; result?: unknown; description?: string }>(
      api,
      'POST',
      `${botApiPath}/${method}`,
      parameters,
    );
  const choose = (accountId: number, inlineQueryId: string, resultId: string) =>
    requestJson<{ message: TestMessage } | undefined>(
      api,
      'POST',
      `${accountPath(accountId)}/inline-queries/${inlineQueryId}/chosen-results`,
      { result_id: resultId },
    );
  /** Chooses a result with an inline keyboard and returns the inline message ID the bot receives. */
  const chooseResultForInlineMessageId = async (
    accountId: number,
    inlineQueryId: string,
    resultId: string,
  ) => {
    await readUpdates();
    await choose(accountId, inlineQueryId, resultId);
    const chosenResult = (await readUpdates()).find((update) => update.chosen_inline_result)
      ?.chosen_inline_result as { inline_message_id?: string } | undefined;
    const inlineMessageId = chosenResult?.inline_message_id;
    if (inlineMessageId === undefined) {
      throw new Error(`Expected result ${resultId} to have an inline message ID`);
    }
    return inlineMessageId;
  };
  return {
    ...base,
    grace: base.grace!,
    otherBot: base.otherBot!,
    callBot,
    sendQuery: async (
      accountId: number,
      chat: typeof privateChat | typeof supergroupChat = privateChat,
      query = 'cats',
    ) =>
      (await requestJson<{ inline_query: TestInlineQuery }>(
        api,
        'POST',
        `${accountPath(accountId)}/inline-queries`,
        { bot_id: bot.id, chat, query },
      )).body.inline_query,
    getInlineQuery: async (accountId: number, inlineQueryId: string) =>
      (await requestJson<{ inline_query: TestInlineQuery }>(
        api,
        'GET',
        `${accountPath(accountId)}/inline-queries/${inlineQueryId}`,
      )).body.inline_query,
    answer: (inlineQueryId: string, results: readonly Record<string, unknown>[]) =>
      callBot(bot.botApiPath, 'answerInlineQuery', { inline_query_id: inlineQueryId, results }),
    choose,
    chooseResultForInlineMessageId,
  };
}

/** Edits an inline message's media to an uploaded photo, which an inline message cannot take. */
async function uploadMediaEdit(api: EmulationApi, botApiPath: string, inlineMessageId: string) {
  const form = new FormData();
  form.set('inline_message_id', inlineMessageId);
  form.set('media', JSON.stringify({ type: 'photo', media: 'attach://cat' }));
  form.set('cat', new File([jpegImage(64, 48)], 'cat.jpg'));
  const response = await api.request(`${botApiPath}/editMessageMedia`, {
    method: 'POST',
    body: form,
  });
  return {
    status: response.status,
    body: await response.json() as { ok: boolean; result?: unknown; description?: string },
  };
}

const urlPhotoResult = {
  type: 'photo',
  id: 'cat',
  photo_url: CAT_PHOTO_URL,
  thumbnail_url: THUMBNAIL_URL,
  photo_width: 640,
  photo_height: 480,
  title: 'A cat',
  description: 'Sleeping',
  caption: '*Purr*',
  parse_mode: 'MarkdownV2',
  show_caption_above_media: true,
};

const urlDocumentResult = {
  type: 'document',
  id: 'cats-pdf',
  title: 'Cats',
  document_url: CATS_PDF_URL,
  mime_type: 'application/pdf',
  caption: 'All about cats',
  reply_markup: { inline_keyboard: [[{ text: 'Like', callback_data: 'like' }]] },
};

Deno.test('an account sends photos and documents that an inline result names by URL', async () => {
  await using fixture = await createInlineMediaFixture();
  const {
    ada,
    bot,
    privateChat,
    sendQuery,
    getInlineQuery,
    answer,
    choose,
    getHistory,
    readUpdates,
  } = fixture;
  const inlineQuery = await sendQuery(ada.id);
  const answered = await answer(inlineQuery.id, [urlPhotoResult, urlDocumentResult]);
  assertEqualsInFieldOrder(
    answered.body,
    { ok: true, result: true },
    'Expected the answer to be accepted',
  );
  assertEqualsInFieldOrder(
    (await getInlineQuery(ada.id, inlineQuery.id)).answer?.results,
    [
      { type: 'photo', id: 'cat', title: 'A cat', description: 'Sleeping' },
      { type: 'document', id: 'cats-pdf', title: 'Cats' },
    ],
    'Expected the account to see the listing',
  );

  const chosenPhoto = await choose(ada.id, inlineQuery.id, 'cat');
  const photoMessage = chosenPhoto.body?.message;
  assertEquals(
    [
      chosenPhoto.status,
      photoMessage?.photo?.map(({ width, height }) => [width, height]),
      photoMessage?.caption,
      photoMessage?.show_caption_above_media,
      photoMessage?.via_bot?.id,
    ],
    [201, [[640, 480]], 'Purr', true, bot.id],
    'Expected the photo downloaded from the URL, sent through the bot',
  );
  const chosenDocument = await choose(ada.id, inlineQuery.id, 'cats-pdf');
  const documentMessage = chosenDocument.body?.message;
  assertEquals(
    [
      chosenDocument.status,
      documentMessage?.document?.file_name,
      documentMessage?.document?.mime_type,
      documentMessage?.caption,
      documentMessage?.via_bot?.id,
    ],
    [201, 'cats.pdf', 'application/pdf', 'All about cats', bot.id],
    'Expected the document named after the URL, sent through the bot',
  );
  const history = await getHistory(ada.id, privateChat);
  assertEquals(
    history.slice(-2).map((message) => message.message_id),
    [photoMessage?.message_id, documentMessage?.message_id],
    'Expected both results in the conversation',
  );

  const updates = await readUpdates();
  const chosenResults = updates.flatMap((update) =>
    update.chosen_inline_result === undefined ? [] : [update.chosen_inline_result]
  ) as Array<Record<string, unknown>>;
  assertEquals(
    chosenResults.map(({ result_id, inline_message_id }) => [
      result_id,
      typeof inline_message_id,
    ]),
    [['cat', 'undefined'], ['cats-pdf', 'string']],
    'Expected each choice, with an inline message ID for the result with a keyboard',
  );

  // Telegram downloads the media each time an account sends the result.
  const resent = await choose(ada.id, inlineQuery.id, 'cat');
  if (
    resent.status !== 201 ||
    resent.body?.message.photo?.[0]?.file_unique_id === photoMessage?.photo?.[0]?.file_unique_id
  ) {
    throw new Error('Expected sending the result again to download the photo anew');
  }
});

Deno.test('a result naming media by URL sends its input_message_content instead', async () => {
  await using fixture = await createInlineMediaFixture();
  const { ada, sendQuery, answer, choose } = fixture;
  const inlineQuery = await sendQuery(ada.id);
  const answered = await answer(inlineQuery.id, [
    {
      ...urlPhotoResult,
      // The emulated web serves nothing here: only the listing shows the photo.
      photo_url: 'https://cdn.example.com/unserved.jpg',
      input_message_content: { message_text: 'A cat, described' },
    },
    { ...urlDocumentResult, input_message_content: { message_text: 'A PDF, described' } },
  ]);
  const chosen = [
    await choose(ada.id, inlineQuery.id, 'cat'),
    await choose(ada.id, inlineQuery.id, 'cats-pdf'),
  ];
  assertEqualsInFieldOrder(
    [answered.body, ...chosen.map(({ status, body }) => [status, body?.message.text])],
    [{ ok: true, result: true }, [201, 'A cat, described'], [201, 'A PDF, described']],
    'Expected the text in place of the media',
  );
});

Deno.test('answerInlineQuery checks results naming media by URL and records no part of a refused answer', async () => {
  await using fixture = await createInlineMediaFixture();
  const { api, ada, bot, otherBot, accountPath, callBot, sendQuery, getInlineQuery, answer } =
    fixture;
  await requestJson(api, 'POST', `${accountPath(ada.id)}/messages`, {
    to: { type: 'private', botId: otherBot.id },
    text: '/start',
  });
  const sendPhotoFileId = async (botApiPath: string) =>
    ((await callBot(botApiPath, 'sendPhoto', { chat_id: ada.id, photo: CAT_PHOTO_URL })).body
      .result as TestMessage).photo?.[0]?.file_id;
  const ownPhotoFileId = await sendPhotoFileId(bot.botApiPath);
  const otherBotPhotoFileId = await sendPhotoFileId(otherBot.botApiPath);
  const inlineQuery = await sendQuery(ada.id);
  const article = {
    type: 'article',
    id: 'article',
    title: 'Cats',
    input_message_content: { message_text: 'Cats' },
  };
  const refusals = [
    [article, { type: 'photo', id: 'cat', photo_file_id: otherBotPhotoFileId }],
    [article, { type: 'document', id: 'cat', title: 'Cat', document_file_id: ownPhotoFileId }],
    [article, { ...urlPhotoResult, photo_url: 'ftp://cdn.example.com/cat.jpg' }],
    [article, { ...urlDocumentResult, document_url: 'ftp://cdn.example.com/cats.pdf' }],
    [article, { ...urlPhotoResult, thumbnail_url: '' }],
    [article, { ...urlPhotoResult, thumbnail_url: 'ftp://cdn.example.com/thumbnail.jpg' }],
    [article, { ...urlDocumentResult, thumbnail_url: 'ftp://cdn.example.com/thumbnail.jpg' }],
    [article, { ...urlDocumentResult, mime_type: 'image/jpeg' }],
    [article, { ...urlDocumentResult, mime_type: undefined }],
    [article, { ...urlDocumentResult, title: '' }],
    [article, { ...urlPhotoResult, caption: 'a'.repeat(1_025), parse_mode: undefined }],
    [article, { ...urlPhotoResult, id: 'article' }],
  ];
  const descriptions = [];
  for (const results of refusals) {
    descriptions.push((await answer(inlineQuery.id, results)).body.description);
  }
  assertEquals(
    descriptions,
    [
      "Bad Request: wrong remote file identifier specified: can't unserialize it",
      "Bad Request: can't use file of type Photo as Document",
      'Bad Request: WEBDOCUMENT_URL_INVALID',
      'Bad Request: WEBDOCUMENT_URL_INVALID',
      'Bad Request: PHOTO_THUMB_URL_EMPTY',
      'Bad Request: WEBDOCUMENT_URL_INVALID',
      'Bad Request: WEBDOCUMENT_URL_INVALID',
      'Bad Request: unallowed document MIME type',
      'Bad Request: invalid answerInlineQuery parameters',
      'Bad Request: FILE_TITLE_EMPTY',
      'Bad Request: MEDIA_CAPTION_TOO_LONG',
      'Bad Request: RESULT_ID_DUPLICATE',
    ],
    "Expected Telegram's errors",
  );
  assertEquals(
    (await getInlineQuery(ada.id, inlineQuery.id)).status,
    'awaiting_answer',
    'Expected refused answers to leave the query unanswered',
  );
  // TDLib reads the declared type by its prefix, so parameters after it are allowed.
  const accepted = await answer(inlineQuery.id, [
    { ...urlDocumentResult, mime_type: 'application/pdf; charset=binary' },
  ]);
  assertEqualsInFieldOrder(
    accepted.body,
    { ok: true, result: true },
    'Expected the PDF type to be accepted',
  );
});

Deno.test('an account cannot send media at a URL the emulated web does not serve as the result kind', async () => {
  await using fixture = await createInlineMediaFixture();
  const {
    ada,
    privateChat,
    registerWebResource,
    sendQuery,
    answer,
    choose,
    getHistory,
    readUpdates,
  } = fixture;
  const gifImage = new Uint8Array(13);
  gifImage.set(new TextEncoder().encode('GIF89a'));
  gifImage.set([4, 0, 3, 0], 6);
  const mislabeledGifUrl = 'https://cdn.example.com/cat-animation.jpg';
  await registerWebResource(mislabeledGifUrl, 'image/jpeg', gifImage);
  const inlineQuery = await sendQuery(ada.id);
  await answer(inlineQuery.id, [
    { ...urlPhotoResult, id: 'unserved', photo_url: 'https://cdn.example.com/unserved.jpg' },
    // An inline photo must be a JPEG image, unlike a photo that sendPhoto sends by URL.
    { ...urlPhotoResult, id: 'pdf-as-photo', photo_url: CATS_PDF_URL },
    { ...urlPhotoResult, id: 'gif-as-photo', photo_url: mislabeledGifUrl },
    { ...urlDocumentResult, id: 'photo-as-document', document_url: CAT_PHOTO_URL },
  ]);
  const historyBefore = await getHistory(ada.id, privateChat);
  await readUpdates();

  const statuses = [
    (await choose(ada.id, inlineQuery.id, 'unserved')).status,
    (await choose(ada.id, inlineQuery.id, 'pdf-as-photo')).status,
    (await choose(ada.id, inlineQuery.id, 'gif-as-photo')).status,
    (await choose(ada.id, inlineQuery.id, 'photo-as-document')).status,
  ];
  assertEquals(statuses, [502, 422, 422, 422], 'Expected unusable media to be refused');
  assertEquals(
    [(await getHistory(ada.id, privateChat)).length, (await readUpdates()).length],
    [historyBefore.length, 0],
    'Expected no message and no chosen result',
  );
});

Deno.test('URL media follows supergroup permissions, blocking, cached answers and inline edits', async () => {
  await using fixture = await createInlineMediaFixture();
  const {
    api,
    ada,
    grace,
    bot,
    otherBot,
    privateChat,
    supergroupChat,
    accountPath,
    supergroupPath,
    callBot,
    sendQuery,
    answer,
    choose,
    chooseResultForInlineMessageId,
    getHistory,
  } = fixture;

  // Grace may write in the supergroup but not send photos there.
  const permissionsResponse = await requestJson(
    api,
    'PUT',
    `${supergroupPath(ada.id)}/permissions`,
    {
      permissions: {
        can_send_messages: true,
        can_send_documents: true,
        can_send_other_messages: true,
      },
    },
  );
  const groupQuery = await sendQuery(grace.id, supergroupChat);
  await answer(groupQuery.id, [urlPhotoResult, urlDocumentResult]);
  const photoRefusal = await choose(grace.id, groupQuery.id, 'cat');
  const sentDocument = await choose(grace.id, groupQuery.id, 'cats-pdf');
  const groupHistory = await getHistory(grace.id, supergroupChat);
  assertEquals(
    [
      permissionsResponse.status,
      photoRefusal.status,
      sentDocument.status,
      groupHistory.at(-1)?.document?.file_name,
      groupHistory.at(-1)?.via_bot?.id,
    ],
    [204, 403, 201, 'cats.pdf', bot.id],
    'Expected only the document to be sent to the supergroup',
  );

  // The answer to Ada's query is not personal, so Grace's same query receives it too.
  const adaQuery = await sendQuery(ada.id, privateChat, 'kittens');
  await answer(adaQuery.id, [urlPhotoResult, urlDocumentResult]);
  const graceQuery = await sendQuery(grace.id, { type: 'private', botId: bot.id }, 'kittens');
  await requestJson(api, 'POST', `${accountPath(grace.id)}/messages`, {
    to: { type: 'private', botId: bot.id },
    text: '/start',
  });
  const fromCachedAnswer = await choose(grace.id, graceQuery.id, 'cat');
  assertEquals(
    [graceQuery.status, fromCachedAnswer.status, fromCachedAnswer.body?.message.photo?.length],
    ['answered', 201, 1],
    'Expected the cached answer to send the photo, downloaded for Grace',
  );
  await requestJson(api, 'PUT', `${accountPath(grace.id)}/blocked-bots/${bot.id}`);
  assertEquals(
    (await choose(grace.id, graceQuery.id, 'cat')).status,
    409,
    'Expected a blocked bot to refuse the result',
  );

  // The bot edits the inline message it sent the document as.
  const inlineMessageId = await chooseResultForInlineMessageId(ada.id, adaQuery.id, 'cats-pdf');
  const edits = [
    await callBot(bot.botApiPath, 'editMessageCaption', {
      inline_message_id: inlineMessageId,
      caption: 'Cats, revised',
    }),
    await callBot(bot.botApiPath, 'editMessageMedia', {
      inline_message_id: inlineMessageId,
      media: { type: 'photo', media: CAT_PHOTO_URL },
    }),
    await uploadMediaEdit(api, bot.botApiPath, inlineMessageId),
    await callBot(otherBot.botApiPath, 'editMessageCaption', {
      inline_message_id: inlineMessageId,
      caption: 'Dogs',
    }),
  ].map(({ body }) => body.ok ? body.result : body.description);
  const editedMessage = (await getHistory(ada.id, privateChat)).at(-1);
  assertEquals(
    [edits, editedMessage?.photo?.length, editedMessage?.via_bot?.id],
    [
      [
        true,
        true,
        'Bad Request: invalid message content specified',
        'Bad Request: MESSAGE_ID_INVALID',
      ],
      1,
      bot.id,
    ],
    'Expected the inline bot alone to edit the message, without uploads',
  );
});

Deno.test('a bot edits an inline message into a rich message with files named by URL', async () => {
  await using fixture = await createInlineMediaFixture();
  const {
    ada,
    bot,
    privateChat,
    sendQuery,
    answer,
    chooseResultForInlineMessageId,
    callBot,
    getHistory,
  } = fixture;
  const inlineQuery = await sendQuery(ada.id);
  await answer(inlineQuery.id, [{
    type: 'article',
    id: 'fact',
    title: 'Cat fact',
    input_message_content: { message_text: 'Cats sleep a lot' },
    reply_markup: { inline_keyboard: [[{ text: 'More', callback_data: 'more' }]] },
  }]);
  const inlineMessageId = await chooseResultForInlineMessageId(ada.id, inlineQuery.id, 'fact');
  const editToRichMessageWithPhotoAt = (photoUrl: string) =>
    callBot(bot.botApiPath, 'editMessageText', {
      inline_message_id: inlineMessageId,
      rich_message: {
        blocks: [
          { type: 'photo', photo: { type: 'photo', media: photoUrl } },
          { type: 'document', document: { type: 'document', media: CATS_PDF_URL } },
        ],
      },
    });

  // No resource of the session's emulated web serves this URL.
  const unservedEdit = await editToRichMessageWithPhotoAt('https://cdn.example.com/missing.jpg');
  const servedEdit = await editToRichMessageWithPhotoAt(CAT_PHOTO_URL);
  const editedMessage = (await getHistory(ada.id, privateChat)).at(-1);
  const [photoBlock, documentBlock] = editedMessage?.rich_message?.blocks ?? [];
  assertEquals(
    [
      [unservedEdit, servedEdit].map(({ body }) => body.ok ? body.result : body.description),
      photoBlock?.type === 'photo'
        ? photoBlock.photo.map(({ width, height }) => [width, height])
        : undefined,
      documentBlock?.type === 'document' ? documentBlock.document.file_name : undefined,
      documentBlock?.type === 'document' ? documentBlock.document.mime_type : undefined,
      editedMessage?.via_bot?.id,
    ],
    [
      ['Bad Request: failed to get HTTP URL content', true],
      [[640, 480]],
      'cats.pdf',
      'application/pdf',
      bot.id,
    ],
    'Expected the inline message to show the files downloaded from the emulated web',
  );
});

const urlVideoResult = {
  type: 'video',
  id: 'purring',
  video_url: CAT_VIDEO_URL,
  mime_type: 'video/mp4',
  thumbnail_url: THUMBNAIL_URL,
  title: 'Purring',
  description: 'A cat purrs',
  caption: 'Listen',
  show_caption_above_media: true,
  video_width: 640,
  video_height: 360,
  video_duration: 12,
};

const urlVoiceResult = {
  type: 'voice',
  id: 'meow',
  voice_url: CAT_VOICE_URL,
  title: 'Meow',
  caption: 'Hello',
  voice_duration: 3,
};

Deno.test('an account sends videos and voice notes that inline results name by file_id or URL', async () => {
  await using fixture = await createInlineMediaFixture();
  const { ada, bot, callBot, sendQuery, getInlineQuery, answer, choose } = fixture;
  const sentVideo = (await callBot(bot.botApiPath, 'sendVideo', {
    chat_id: ada.id,
    video: CAT_VIDEO_URL,
    duration: 5,
    width: 320,
    height: 180,
  })).body.result as TestMessage;
  const sentVoice = (await callBot(bot.botApiPath, 'sendVoice', {
    chat_id: ada.id,
    voice: CAT_VOICE_URL,
    duration: 2,
  })).body.result as TestMessage;
  const inlineQuery = await sendQuery(ada.id);
  const answered = await answer(inlineQuery.id, [
    urlVideoResult,
    urlVoiceResult,
    { type: 'video', id: 'cached-video', video_file_id: sentVideo.video?.file_id, title: 'Again' },
    { type: 'voice', id: 'cached-voice', voice_file_id: sentVoice.voice?.file_id, title: '' },
  ]);
  assertEqualsInFieldOrder(
    answered.body,
    { ok: true, result: true },
    'Expected the answer to be accepted',
  );
  assertEqualsInFieldOrder(
    (await getInlineQuery(ada.id, inlineQuery.id)).answer?.results,
    [
      { type: 'video', id: 'purring', title: 'Purring', description: 'A cat purrs' },
      { type: 'voice', id: 'meow', title: 'Meow' },
      { type: 'video', id: 'cached-video', title: 'Again' },
      { type: 'voice', id: 'cached-voice' },
    ],
    'Expected the account to see the listing',
  );

  const messages = [];
  for (const resultId of ['purring', 'meow', 'cached-video', 'cached-voice']) {
    const chosen = await choose(ada.id, inlineQuery.id, resultId);
    if (chosen.status !== 201 || chosen.body === undefined) {
      throw new Error(`Expected ${resultId} to be sent, received ${chosen.status}`);
    }
    messages.push(chosen.body.message);
  }
  const [urlVideo, urlVoice, cachedVideo, cachedVoice] = messages;
  assertEquals(
    [
      urlVideo.video && [
        urlVideo.video.duration,
        urlVideo.video.width,
        urlVideo.video.height,
        urlVideo.video.file_name,
        urlVideo.video.mime_type,
      ],
      urlVideo.caption,
      urlVideo.show_caption_above_media,
      urlVoice.voice && [urlVoice.voice.duration, urlVoice.voice.mime_type],
      urlVoice.caption,
      cachedVideo.video?.duration,
      cachedVoice.voice?.duration,
      messages.map((message) => message.via_bot?.id),
    ],
    [
      [12, 640, 360, 'purring.mp4', 'video/mp4'],
      'Listen',
      true,
      [3, 'audio/ogg'],
      'Hello',
      5,
      2,
      [bot.id, bot.id, bot.id, bot.id],
    ],
    'Expected the downloaded media with the attributes the bot specified, and the stored media',
  );
});

Deno.test('answerInlineQuery checks video and voice results by their own rules', async () => {
  await using fixture = await createInlineMediaFixture();
  const { ada, bot, callBot, sendQuery, answer, choose } = fixture;
  const sentVideo = (await callBot(bot.botApiPath, 'sendVideo', {
    chat_id: ada.id,
    video: CAT_VIDEO_URL,
  })).body.result as TestMessage;
  const inlineQuery = await sendQuery(ada.id);
  const refusals = [
    [{ ...urlVideoResult, title: '' }],
    [{ ...urlVideoResult, mime_type: 'video/webm' }],
    [{ ...urlVideoResult, mime_type: undefined }],
    [{ ...urlVideoResult, mime_type: 'text/html' }],
    [{ ...urlVoiceResult, voice_url: 'ftp://cdn.example.com/meow.ogg' }],
    [{ type: 'voice', id: 'meow', voice_file_id: sentVideo.video?.file_id, title: 'Meow' }],
    [{ ...urlVoiceResult, description: 'Not a voice field' }],
    [{ ...urlVideoResult, thumbnail_url: undefined }],
    [{ ...urlVideoResult, thumbnail_url: 'ftp://cdn.example.com/thumbnail.jpg' }],
  ];
  const descriptions = [];
  for (const results of refusals) {
    descriptions.push((await answer(inlineQuery.id, results)).body.description);
  }
  assertEquals(
    descriptions,
    [
      'Bad Request: VIDEO_TITLE_EMPTY',
      'Bad Request: unallowed video MIME type',
      'Bad Request: invalid answerInlineQuery parameters',
      'Bad Request: inline query results with an embedded video player must specify input_message_content',
      'Bad Request: WEBDOCUMENT_URL_INVALID',
      "Bad Request: can't use file of type Video as VoiceNote",
      'Bad Request: invalid answerInlineQuery parameters',
      'Bad Request: invalid answerInlineQuery parameters',
      'Bad Request: WEBDOCUMENT_URL_INVALID',
    ],
    "Expected Telegram's and the emulator's errors",
  );

  // An embedded video player is only listed: the result sends its input_message_content.
  const answered = await answer(inlineQuery.id, [{
    ...urlVideoResult,
    video_url: 'https://video.example.com/watch?v=purring',
    mime_type: 'text/html',
    input_message_content: { message_text: 'https://video.example.com/watch?v=purring' },
  }]);
  const chosen = await choose(ada.id, inlineQuery.id, 'purring');
  assertEqualsInFieldOrder(
    [answered.body, chosen.status, chosen.body?.message.text, chosen.body?.message.video],
    [{ ok: true, result: true }, 201, 'https://video.example.com/watch?v=purring', undefined],
    'Expected the embedded player to send its text',
  );
});

Deno.test('video and voice results follow the inline media contracts, permissions and edits', async () => {
  await using fixture = await createInlineMediaFixture();
  const {
    api,
    ada,
    grace,
    bot,
    privateChat,
    supergroupChat,
    supergroupPath,
    registerWebResource,
    callBot,
    sendQuery,
    answer,
    choose,
    getHistory,
    readUpdates,
  } = fixture;
  // Inline results take only MPEG-4 videos and OGG voice notes.
  await registerWebResource(
    'https://cdn.example.com/clips/purring.webm',
    'video/webm',
    new Uint8Array([1]),
  );
  await registerWebResource(
    'https://cdn.example.com/voice/meow.mp3',
    'audio/mpeg',
    new Uint8Array([1]),
  );
  const inlineQuery = await sendQuery(ada.id);
  await answer(inlineQuery.id, [
    { ...urlVideoResult, id: 'webm', video_url: 'https://cdn.example.com/clips/purring.webm' },
    { ...urlVoiceResult, id: 'mp3', voice_url: 'https://cdn.example.com/voice/meow.mp3' },
    {
      ...urlVideoResult,
      reply_markup: { inline_keyboard: [[{ text: 'Like', callback_data: 'like' }]] },
    },
    {
      ...urlVoiceResult,
      reply_markup: { inline_keyboard: [[{ text: 'Like', callback_data: 'like' }]] },
    },
  ]);
  assertEquals(
    [
      (await choose(ada.id, inlineQuery.id, 'webm')).status,
      (await choose(ada.id, inlineQuery.id, 'mp3')).status,
    ],
    [422, 422],
    'Expected media of other types to be refused',
  );

  // The bot edits the inline video's media and the inline voice note's caption only.
  await readUpdates();
  await choose(ada.id, inlineQuery.id, 'purring');
  await choose(ada.id, inlineQuery.id, 'meow');
  const [videoMessageId, voiceMessageId] = (await readUpdates()).flatMap((update) =>
    update.chosen_inline_result === undefined
      ? []
      : [(update.chosen_inline_result as { inline_message_id: string }).inline_message_id]
  );
  const edits = [
    await callBot(bot.botApiPath, 'editMessageMedia', {
      inline_message_id: videoMessageId,
      media: { type: 'video', media: CAT_VIDEO_URL, caption: 'Purring, again', duration: 7 },
    }),
    await callBot(bot.botApiPath, 'editMessageCaption', {
      inline_message_id: voiceMessageId,
      caption: 'Hello again',
    }),
    await callBot(bot.botApiPath, 'editMessageMedia', {
      inline_message_id: voiceMessageId,
      media: { type: 'photo', media: CAT_PHOTO_URL },
    }),
  ].map(({ body }) => body.ok ? body.result : body.description);
  const [videoMessage, voiceMessage] = (await getHistory(ada.id, privateChat)).slice(-2);
  assertEquals(
    [edits, videoMessage.video?.duration, videoMessage.caption, voiceMessage.caption],
    [
      [true, true, "Bad Request: message media can't be edited"],
      7,
      'Purring, again',
      'Hello again',
    ],
    'Expected the video media and the voice caption to be edited',
  );

  // Grace may send neither videos nor voice notes to the supergroup.
  await requestJson(api, 'PUT', `${supergroupPath(ada.id)}/permissions`, {
    permissions: { can_send_messages: true, can_send_other_messages: true },
  });
  const groupQuery = await sendQuery(grace.id, supergroupChat);
  await answer(groupQuery.id, [urlVideoResult, urlVoiceResult]);
  assertEquals(
    [
      (await choose(grace.id, groupQuery.id, 'purring')).status,
      (await choose(grace.id, groupQuery.id, 'meow')).status,
    ],
    [403, 403],
    'Expected the media permissions to apply',
  );
});
