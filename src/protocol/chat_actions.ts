/** The actions a bot shows, by their lowercase Bot API names; `cancel` shows none. */
export const SHOWN_CHAT_ACTIONS = [
  'typing',
  'record_video',
  'upload_video',
  'record_voice',
  'upload_voice',
  'upload_photo',
  'upload_document',
  'choose_sticker',
  'find_location',
  'record_video_note',
  'upload_video_note',
] as const;

/** A chat action a bot shows, which `cancel` is not. */
export type ShownChatActionType = typeof SHOWN_CHAT_ACTIONS[number];
