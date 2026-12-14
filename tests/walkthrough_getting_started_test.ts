import { Bot } from 'grammy/bot.ts';

import { createTestInProcessEmulator } from './support/emulation_api.ts';

// Follows docs/clients/typescript/getting-started.md, whose snippet `deno task check` type-checks,
// with an in-process emulator in place of the one `deno task start` serves.
Deno.test('the getting-started test: the bot greets an account that sends /start', async () => {
  await using emulator = createTestInProcessEmulator();
  const { fetch } = emulator;
  const { result: session } = await emulator.client.createSession();
  try {
    const { result: { token, bot: botProfile } } = await session.createBot({
      first_name: 'Greeter',
      username: 'greeter_bot',
    });
    const { result: { account } } = await session.createAccount({ first_name: 'Ada' });

    const bot = new Bot(token, { client: { apiRoot: session.botApiRoot, fetch } });
    bot.command('start', (ctx) =>
      ctx.reply(`Welcome, ${ctx.from?.first_name}!`, {
        reply_parameters: { message_id: ctx.msg.message_id },
      }));
    const polling = bot.start();
    // `await polling` below reports an error the bot stops with; until then, it is not unhandled.
    polling.catch(() => {});

    try {
      const activity = session.botActivity({ bot_id: botProfile.id });
      const chat = { type: 'private', botId: botProfile.id } as const;

      const { result: command, receipt } = await account.sendMessage({ to: chat, text: '/start' });

      await activity.waitFor(
        {
          method: 'sendMessage',
          chat_id: account.id,
          ok: true,
          parameters: { reply_parameters: JSON.stringify({ message_id: command.message_id }) },
        },
        { after: receipt },
      );
      const greeting = (await account.getMessages({ chat })).find(({ from, reply_to_message }) =>
        from.id === botProfile.id && reply_to_message?.message_id === command.message_id
      );
      if (greeting?.text !== 'Welcome, Ada!') {
        throw new Error(`Expected the bot's greeting, received ${greeting?.text}`);
      }
    } finally {
      await bot.stop();
      await polling;
    }
  } finally {
    await session.end();
  }
});
