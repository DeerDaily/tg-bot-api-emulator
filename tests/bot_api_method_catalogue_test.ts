import { assertEquals } from '@std/assert';
import { findBotApiMethod } from '../src/api/sessions/bot_api/method_catalogue.ts';

Deno.test('findBotApiMethod finds a method by its current name in any letter case', () => {
  for (const requestedName of ['sendMessage', 'SENDMESSAGE', 'sendmessage', 'SeNdMeSsAgE']) {
    assertEquals(
      findBotApiMethod(requestedName)?.name,
      'sendMessage',
      `Expected ${requestedName} to find sendMessage`,
    );
  }
});

Deno.test("findBotApiMethod finds a method by Telegram's older name of it, in any letter case", () => {
  const cases: readonly [requestedName: string, currentName: string][] = [
    ['kickChatMember', 'banChatMember'],
    ['KICKCHATMEMBER', 'banChatMember'],
    ['getChatMembersCount', 'getChatMemberCount'],
    ['getchatmemberscount', 'getChatMemberCount'],
  ];
  for (const [requestedName, currentName] of cases) {
    assertEquals(
      findBotApiMethod(requestedName)?.name,
      currentName,
      `Expected ${requestedName} to resolve to ${currentName}`,
    );
  }
});

Deno.test('findBotApiMethod finds no method for a name the emulator does not implement', () => {
  for (const requestedName of ['', 'notAMethod', 'close', 'logOut', 'sendMessages', 'banChat']) {
    assertEquals(
      findBotApiMethod(requestedName),
      undefined,
      `Expected ${JSON.stringify(requestedName)} to find nothing`,
    );
  }
});
