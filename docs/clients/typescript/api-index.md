# API index

[Guide index](README.md)

Every operation of the TypeScript client, grouped by what it is for, with the guide page that shows
it in use. Each operation's documentation comment in
[`clients/typescript/types.ts`](../../../clients/typescript/types.ts) and
[`emulation_session_client.ts`](../../../clients/typescript/emulation_session_client.ts) states its
exact contract. The inputs and results of an operation declared in
[`src/api/contracts/`](../../../src/api/contracts/) are inferred from its contract, whose field
comments document them.

Every action resolves to `{ result, receipt }`: what the tables and guide pages say it returns is
its `result`, and its `receipt` is the
[action receipt](observing-bot-behavior.md#positions-and-waits) that a wait can start after. An
action without a result, such as `deleteMessage` or `addChatMember`, resolves to its receipt alone.
Reads, such as `getMessages`, resolve to what they read, and ending a session resolves to nothing.

## Client and session

| Operation                                                   | Purpose                                                           | Guide                                                       |
| ----------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| `new TelegramEmulationClient(url, { fetch? })`              | Connects to an emulator                                           | [Getting started](getting-started.md)                       |
| `createInProcessEmulator({ publicOrigin? })`                | Runs an emulator in the test process, with `client` and `fetch`   | [In-process emulator](in-process-emulator.md)               |
| `client.createSession({ upload_profile? })`                 | Creates an isolated session                                       | [Sessions and fixtures](sessions-and-fixtures.md)           |
| `session.id`, `session.botApiRoot`, `session.uploadProfile` | The session's identity, Bot API root and upload limits            | [Sessions and fixtures](sessions-and-fixtures.md)           |
| `session.createBot(input)`                                  | Registers a bot; returns its token and profile                    | [Sessions and fixtures](sessions-and-fixtures.md)           |
| `session.createAccount(input)`                              | Registers an account; returns its client                          | [Sessions and fixtures](sessions-and-fixtures.md)           |
| `session.getMe(token)`                                      | Reads a bot's profile as `getMe` returns it                       | [Sessions and fixtures](sessions-and-fixtures.md)           |
| `session.end()`                                             | Discards the session and everything in it                         | [Sessions and fixtures](sessions-and-fixtures.md)           |
| `session.downloadFile(fileUniqueId)`                        | Reads the content of a file of the session's messages             | [Media and files](media-and-files.md)                       |
| `session.registerWebResource(input)`                        | Serves content at a URL of the session's emulated web             | [Test controls](test-controls.md)                           |
| `session.queueRateLimitResponses(input)`                    | Makes a bot's next calls fail with `429 Too Many Requests`        | [Test controls](test-controls.md)                           |
| `session.getRateLimitResponses(botId)`                      | Lists the rate limit answers still queued                         | [Test controls](test-controls.md)                           |
| `session.queueServerErrorResponses(input)`                  | Makes a bot's next calls fail with `500` or `503`                 | [Test controls](test-controls.md#server-error-answers)      |
| `session.getServerErrorResponses(botId)`                    | Lists the server error answers still queued                       | [Test controls](test-controls.md#server-error-answers)      |
| `session.setWebhookDelivery(input)`                         | Chooses automatic or manual webhook scheduling for a bot          | [Test controls](test-controls.md#webhook-delivery-controls) |
| `session.getWebhookDelivery(botId)`                         | Reads a bot's webhook scheduling                                  | [Test controls](test-controls.md#webhook-delivery-controls) |
| `session.getWebhookAttempts(botId)`                         | Lists a bot's webhook attempts and their outcomes                 | [Test controls](test-controls.md#webhook-delivery-controls) |
| `session.releaseWebhookRetry(input)`                        | Sends a failed webhook attempt's update again at once             | [Test controls](test-controls.md#webhook-delivery-controls) |
| `session.expireWebhookAttempt(input)`                       | Makes a webhook attempt's deadline arrive                         | [Test controls](test-controls.md#webhook-delivery-controls) |
| `session.expirePoll(pollId)`                                | Closes a poll as its closing time arriving does                   | [Polls](polls.md)                                           |
| `session.expireChatMemberRestriction(input)`                | Ends a temporary restriction                                      | [Permissions and moderation](permissions-and-moderation.md) |
| `session.expireChatInviteLink(input)`                       | Makes an invite link's expiry date arrive                         | [Invite links](invite-links.md)                             |
| `session.expireJoinRequesterContact(input)`                 | Ends a join request's contact window as five minutes passing does | [Invite links](invite-links.md)                             |
| `session.expireInlineAnswerCache(inlineQueryId)`            | Expires cached inline answers as their `cache_time` passing does  | [Inline mode](inline-mode.md#fresh-answers-after-the-cache) |

## Bot activity

| Operation                                           | Purpose                                             | Guide                                               |
| --------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------- |
| `session.botActivity(filter?, options?)`            | A view of the log of bot calls and updates          | [Observing bot behavior](observing-bot-behavior.md) |
| `activity.position()`                               | The latest position, at any moment                  | [Observing bot behavior](observing-bot-behavior.md) |
| `activity.waitFor(filter, { after })`               | Waits for the first matching entry after a position | [Observing bot behavior](observing-bot-behavior.md) |
| `activity.assertNone(filter, { after, before })`    | Checks that a recorded range has no matching entry  | [Observing bot behavior](observing-bot-behavior.md) |
| `activity.cursor({ after })`, `cursor.next(filter)` | Waits for a sequence of entries in order            | [Observing bot behavior](observing-bot-behavior.md) |
| `cursor.position`                                   | The position the cursor's next wait starts after    | [Observing bot behavior](observing-bot-behavior.md) |
| `BotActivityTimeoutError`                           | A wait found no matching entry in time              | [Observing bot behavior](observing-bot-behavior.md) |
| `UnexpectedBotActivityError`                        | `assertNone` found matching entries                 | [Observing bot behavior](observing-bot-behavior.md) |

## Account: messages

| Operation                    | Purpose                                               | Guide                                 |
| ---------------------------- | ----------------------------------------------------- | ------------------------------------- |
| `sendMessage`                | Sends text, optionally formatted or as a reply        | [Messages](messages.md)               |
| `getMessages`                | Reads a chat's history, oldest first                  | [Messages](messages.md)               |
| `editMessage`                | Edits the text of the account's message               | [Messages](messages.md)               |
| `editMessageCaption`         | Edits the caption of the account's media message      | [Media and files](media-and-files.md) |
| `deleteMessage`              | Deletes a message for everyone                        | [Messages](messages.md)               |
| `forwardMessage`             | Forwards a message to another chat                    | [Messages](messages.md)               |
| `pinMessage`, `unpinMessage` | Pins and unpins messages                              | [Messages](messages.md)               |
| `getPinnedMessages`          | Reads a chat's pinned messages                        | [Messages](messages.md)               |
| `blockBot`, `unblockBot`     | Stops and restarts a bot                              | [Messages](messages.md)               |
| `getNotifications`           | Reads the notifications the account's app shows       | [Messages](messages.md)               |
| `getChatActions`             | Reads the chat actions, such as typing, the app shows | [Messages](messages.md)               |
| `expireChatAction`           | Ends a chat action as its 5.5-second timeout does     | [Messages](messages.md)               |
| `getMessageDraft`            | Reads the draft of a message the bot is generating    | [Messages](messages.md)               |
| `expireMessageDraft`         | Removes a draft as Telegram's 30-second timeout does  | [Messages](messages.md)               |
| `stopMessageDraft`           | Presses the Stop button of the bot's draft            | [Messages](messages.md)               |

## Account: media, contacts and locations

| Operation         | Purpose                                            | Guide                                               |
| ----------------- | -------------------------------------------------- | --------------------------------------------------- |
| `sendPhoto`       | Sends a photo                                      | [Media and files](media-and-files.md)               |
| `sendDocument`    | Sends a file as a document                         | [Media and files](media-and-files.md)               |
| `sendVideo`       | Sends a video with the duration and size it states | [Media and files](media-and-files.md)               |
| `sendVoice`       | Sends a voice note with the duration it states     | [Media and files](media-and-files.md)               |
| `sendAudio`       | Sends an audio file with the metadata it states    | [Media and files](media-and-files.md)               |
| `sendSticker`     | Sends a static WebP sticker fixture                | [Media and files](media-and-files.md)               |
| `sendMediaGroup`  | Sends an album                                     | [Media and files](media-and-files.md)               |
| `sendContact`     | Shares a contact the account writes                | [Contacts and locations](contacts-and-locations.md) |
| `shareOwnContact` | Shares the account's own phone number              | [Contacts and locations](contacts-and-locations.md) |
| `sendLocation`    | Shares a static location                           | [Contacts and locations](contacts-and-locations.md) |

## Account: buttons, menus and rich messages

| Operation                  | Purpose                                                      | Guide                                     |
| -------------------------- | ------------------------------------------------------------ | ----------------------------------------- |
| `pressButton`              | Presses a callback button chosen by its label or a predicate | [Buttons and menus](buttons-and-menus.md) |
| `pressCallbackButton`      | Presses a callback button by its callback data               | [Buttons and menus](buttons-and-menus.md) |
| `getCallbackQuery`         | Reads a callback query with the bot's answer                 | [Buttons and menus](buttons-and-menus.md) |
| `ButtonSelectionError`     | A selector matched no button, or several                     | [Buttons and menus](buttons-and-menus.md) |
| `getReplyInterface`        | Reads the reply keyboard or forced reply the app shows       | [Buttons and menus](buttons-and-menus.md) |
| `pressReplyKeyboardButton` | Presses a reply keyboard button                              | [Buttons and menus](buttons-and-menus.md) |
| `getBotCommands`           | Reads the commands the app suggests in a private chat        | [Buttons and menus](buttons-and-menus.md) |
| `getSupergroupBotCommands` | Reads the commands the app suggests in a supergroup          | [Buttons and menus](buttons-and-menus.md) |
| `getMenuButton`            | Reads the menu button the app shows                          | [Buttons and menus](buttons-and-menus.md) |

## Account: polls, reactions and inline mode

| Operation                 | Purpose                                          | Guide                         |
| ------------------------- | ------------------------------------------------ | ----------------------------- |
| `sendPoll`                | Sends a poll the account owns                    | [Polls](polls.md)             |
| `stopPoll`                | Stops a poll the account sent                    | [Polls](polls.md)             |
| `answerPoll`              | Votes in a poll, or changes the vote             | [Polls](polls.md)             |
| `getPollAnswer`           | Reads the account's vote with the poll's message | [Polls](polls.md)             |
| `retractPollAnswer`       | Retracts the account's vote                      | [Polls](polls.md)             |
| `setMessageReaction`      | Reacts to a supergroup message, or changes it    | [Reactions](reactions.md)     |
| `getMessageReactions`     | Reads a supergroup message's reactions           | [Reactions](reactions.md)     |
| `removeMessageReaction`   | Removes the account's reaction                   | [Reactions](reactions.md)     |
| `sendInlineQuery`         | Types an inline query for a bot                  | [Inline mode](inline-mode.md) |
| `getInlineQuery`          | Reads an inline query with the bot's answer      | [Inline mode](inline-mode.md) |
| `chooseInlineQueryResult` | Sends a result of the bot's answer               | [Inline mode](inline-mode.md) |

## Account: payments

| Operation                 | Purpose                                                  | Guide                   |
| ------------------------- | -------------------------------------------------------- | ----------------------- |
| `submitCheckout`          | Confirms the checkout of a bot's invoice                 | [Payments](payments.md) |
| `getCheckoutAttempt`      | Reads a checkout attempt with the bot's answer           | [Payments](payments.md) |
| `completeCheckoutAttempt` | Pays the invoice of an approved checkout                 | [Payments](payments.md) |
| `abandonCheckoutAttempt`  | Abandons a pending or approved checkout                  | [Payments](payments.md) |
| `expireCheckoutAttempt`   | Ends a pending checkout as the bot's time to answer does | [Payments](payments.md) |

## Account: supergroups

| Operation                     | Purpose                                           | Guide                                                       |
| ----------------------------- | ------------------------------------------------- | ----------------------------------------------------------- |
| `createSupergroup`            | Creates a supergroup the account owns             | [Supergroups](supergroups.md)                               |
| `addChatMember`               | Adds an account or a bot                          | [Supergroups](supergroups.md)                               |
| `removeChatMember`            | Removes and bans a member                         | [Supergroups](supergroups.md)                               |
| `joinChat`                    | Joins a public supergroup                         | [Supergroups](supergroups.md)                               |
| `leaveChat`                   | Leaves a supergroup                               | [Supergroups](supergroups.md)                               |
| `changeSupergroupTitle`       | Changes the title                                 | [Supergroups](supergroups.md)                               |
| `changeSupergroupDescription` | Changes the description                           | [Supergroups](supergroups.md)                               |
| `setContentProtection`        | Protects the supergroup's content from forwarding | [Supergroups](supergroups.md)                               |
| `promoteChatMember`           | Makes a member an administrator with rights       | [Permissions and moderation](permissions-and-moderation.md) |
| `demoteChatMember`            | Makes an administrator a member again             | [Permissions and moderation](permissions-and-moderation.md) |
| `getChatAdministrators`       | Reads the owner and administrators                | [Permissions and moderation](permissions-and-moderation.md) |
| `setCustomTitle`              | Sets an administrator's custom title              | [Permissions and moderation](permissions-and-moderation.md) |
| `restrictChatMember`          | Restricts what a member may do                    | [Permissions and moderation](permissions-and-moderation.md) |
| `liftChatMemberRestriction`   | Lifts a restriction                               | [Permissions and moderation](permissions-and-moderation.md) |
| `setChatPermissions`          | Sets what members may do by default               | [Permissions and moderation](permissions-and-moderation.md) |
| `joinChatByInviteLink`        | Joins, or asks to join, through an invite link    | [Invite links](invite-links.md)                             |
| `getChatInviteLinks`          | Reads the supergroup's invite links               | [Invite links](invite-links.md)                             |
| `getChatJoinRequests`         | Reads the pending join requests                   | [Invite links](invite-links.md)                             |
| `approveChatJoinRequest`      | Lets a requester in as an administrator           | [Invite links](invite-links.md)                             |
| `declineChatJoinRequest`      | Leaves a requester outside as an administrator    | [Invite links](invite-links.md)                             |

## Helpers and constants

| Operation                   | Purpose                                                                       | Guide                                                                |
| --------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `latest(...positions)`      | The latest of several positions or entries                                    | [Observing bot behavior](observing-bot-behavior.md)                  |
| `listButtons`, `findButton` | Lists a message's buttons, or finds one, without pressing it                  | [Buttons and menus](buttons-and-menus.md)                            |
| `richMessageToPlainText`    | Reads what a rich message shows as plain text                                 | [Rich messages](rich-messages.md)                                    |
| `richTextToPlainText`       | Reads a piece of rich text as plain text                                      | [Rich messages](rich-messages.md)                                    |
| `CONTROL_REFUSAL_REASONS`   | Every `reason` an `EmulationControlError` can carry besides `invalid_request` | [Troubleshooting](troubleshooting.md#the-emulator-refuses-a-request) |

## Errors

| Error                        | Raised when                                                                | Guide                                 |
| ---------------------------- | -------------------------------------------------------------------------- | ------------------------------------- |
| `EmulationControlError`      | The emulator refuses a request, naming its `reason`                        | [Troubleshooting](troubleshooting.md) |
| `EmulationClientError`       | A request fails or breaks its contract; also every `EmulationControlError` | [Troubleshooting](troubleshooting.md) |
| `BotActivityTimeoutError`    | A wait finds no matching entry in time                                     | [Troubleshooting](troubleshooting.md) |
| `UnexpectedBotActivityError` | `assertNone` finds matching entries                                        | [Troubleshooting](troubleshooting.md) |
| `ButtonSelectionError`       | A button selector matches no button, or several                            | [Troubleshooting](troubleshooting.md) |
