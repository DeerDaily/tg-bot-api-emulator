import { assertEquals } from '@std/assert';
import type {
  AccountPrivateChatMessageLookupFailureReason,
  AccountPrivateChatMessageLookupResult,
  AccountSupergroupMessageLookupFailureReason,
  AccountSupergroupMessageLookupResult,
} from '../src/services/domain/account_chat_message.ts';
import {
  PollService,
  type PrivateAccountPollMessageKey,
  type SupergroupAccountPollMessageKey,
} from '../src/services/domain/poll.ts';
import type { PrivateConversation, Supergroup } from '../src/types/virtual_chat.ts';
import type {
  PrivateContentMessage,
  SupergroupContentMessage,
} from '../src/types/virtual_message.ts';

const ACCOUNT_ID = 1_000_001;
const BOT_ID = 1_000_002;
const SUPERGROUP_ID = -1_000_000_000_001;

const conversation: PrivateConversation = {
  kind: 'private',
  accountId: ACCOUNT_ID,
  botId: BOT_ID,
  chatInstance: '-7',
};
const privateTextMessage: PrivateContentMessage = {
  kind: 'private_message',
  id: 'private-text',
  chat: { type: 'private', conversation },
  sender: 'bot',
  sentAtUnixSeconds: 1_700_000_000,
  content: { kind: 'text', text: 'Hello', entities: [] },
  isContentProtected: false,
  isSilent: false,
  isPinned: false,
};
const supergroup: Supergroup = {
  kind: 'supergroup',
  id: SUPERGROUP_ID,
  title: 'Team',
  chatInstance: '-100',
  hasProtectedContent: false,
  defaultPermissions: new Set(),
};
const supergroupTextMessage: SupergroupContentMessage = {
  kind: 'supergroup_message',
  id: 'supergroup-text',
  chat: { type: 'supergroup', chatId: SUPERGROUP_ID },
  sender: { kind: 'bot', botId: BOT_ID },
  sentAtUnixSeconds: 1_700_000_000,
  content: { kind: 'text', text: 'Hello', entities: [] },
  isContentProtected: false,
  isSilent: false,
  isPinned: false,
};
const privatePollMessageKey: PrivateAccountPollMessageKey = {
  accountId: ACCOUNT_ID,
  botId: BOT_ID,
  messageId: 3,
};
const supergroupPollMessageKey: SupergroupAccountPollMessageKey = {
  accountId: ACCOUNT_ID,
  chatId: SUPERGROUP_ID,
  messageId: 3,
};

Deno.test('PollService reports private-chat lookup failures before reading the poll', () => {
  const lookupResults: readonly AccountPrivateChatMessageLookupResult[] = [
    ...([
      'account_not_found',
      'bot_not_found',
      'message_not_found',
    ] satisfies AccountPrivateChatMessageLookupFailureReason[]).map((reason) => ({
      found: false as const,
      reason,
    })),
    { found: true, message: privateTextMessage, chat: conversation },
  ];

  const outcomes = lookupResults.map((lookupResult) => {
    const readKeys: unknown[] = [];
    const polls = new PollService({
      accountChatMessages: {
        findPrivateMessage: (key) => {
          readKeys.push(key);
          return lookupResult;
        },
        findSupergroupMessage: () => {
          throw new Error('Unexpected supergroup lookup');
        },
      },
      polls: {
        getPoll: () => {
          throw new Error('Unexpected poll read');
        },
        setVoterAnswer: () => {
          throw new Error('Unexpected vote');
        },
        closePoll: () => {
          throw new Error('Unexpected poll closure');
        },
      },
      transactions: {
        withinTransaction: (command) => command(),
        emit: () => {
          throw new Error('Unexpected event');
        },
      },
    });
    const answer = polls.getPrivateAccountPollAnswer(privatePollMessageKey);
    const vote = polls.setPrivateAccountPollAnswer({
      ...privatePollMessageKey,
      optionPositions: [0],
    });
    const stop = polls.stopPrivateAccountPoll(privatePollMessageKey);
    return [
      answer.found ? 'found' : answer.reason,
      vote.answered ? 'answered' : vote.reason,
      stop.stopped ? 'stopped' : stop.reason,
      readKeys.length,
    ];
  });

  const expected = [
    ...['account_not_found', 'bot_not_found', 'message_not_found'].map((reason) => [
      reason,
      reason,
      reason,
      3,
    ]),
    ['message_has_no_poll', 'message_has_no_poll', 'message_has_no_poll', 3],
  ];
  assertEquals(outcomes, expected, 'Expected each private lookup failure unchanged');
});

Deno.test('PollService reports supergroup lookup failures before reading the poll', () => {
  const lookupResults: readonly AccountSupergroupMessageLookupResult[] = [
    ...([
      'account_not_found',
      'chat_not_found',
      'not_a_member',
      'message_not_found',
    ] satisfies AccountSupergroupMessageLookupFailureReason[]).map((reason) => ({
      found: false as const,
      reason,
    })),
    { found: true, message: supergroupTextMessage, chat: supergroup },
  ];

  const outcomes = lookupResults.map((lookupResult) => {
    const readKeys: unknown[] = [];
    const polls = new PollService({
      accountChatMessages: {
        findPrivateMessage: () => {
          throw new Error('Unexpected private lookup');
        },
        findSupergroupMessage: (key) => {
          readKeys.push(key);
          return lookupResult;
        },
      },
      polls: {
        getPoll: () => {
          throw new Error('Unexpected poll read');
        },
        setVoterAnswer: () => {
          throw new Error('Unexpected vote');
        },
        closePoll: () => {
          throw new Error('Unexpected poll closure');
        },
      },
      transactions: {
        withinTransaction: (command) => command(),
        emit: () => {
          throw new Error('Unexpected event');
        },
      },
    });
    const answer = polls.getSupergroupAccountPollAnswer(supergroupPollMessageKey);
    const vote = polls.setSupergroupAccountPollAnswer({
      ...supergroupPollMessageKey,
      optionPositions: [0],
    });
    const stop = polls.stopSupergroupAccountPoll(supergroupPollMessageKey);
    return [
      answer.found ? 'found' : answer.reason,
      vote.answered ? 'answered' : vote.reason,
      stop.stopped ? 'stopped' : stop.reason,
      readKeys.length,
    ];
  });

  const expected = [
    ...['account_not_found', 'chat_not_found', 'not_a_member', 'message_not_found'].map(
      (reason) => [reason, reason, reason, 3],
    ),
    ['message_has_no_poll', 'message_has_no_poll', 'message_has_no_poll', 3],
  ];
  assertEquals(outcomes, expected, 'Expected each supergroup lookup failure unchanged');
});
