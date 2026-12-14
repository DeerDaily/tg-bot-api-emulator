/**
 * Whether a Bot API `chat_id` identifies a user, whose private chat it addresses. Telegram's user
 * IDs are positive, and the IDs of groups and channels negative.
 */
export function isUserId(chatId: number): boolean {
  return chatId > 0;
}
