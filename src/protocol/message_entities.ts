/**
 * Entity types that carry nothing beyond their span. Telegram detects mentions, hashtags,
 * cashtags, bot commands, URLs, email addresses and bank card numbers in text by itself.
 */
export const PLAIN_MESSAGE_ENTITY_TYPES = [
  'mention',
  'hashtag',
  'cashtag',
  'bot_command',
  'url',
  'email',
  'bank_card_number',
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'spoiler',
  'code',
  'blockquote',
  'expandable_blockquote',
] as const;

/** A message entity type that carries no fields beyond its UTF-16 span. */
export type PlainTextEntityType = typeof PLAIN_MESSAGE_ENTITY_TYPES[number];
