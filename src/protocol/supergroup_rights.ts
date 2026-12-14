/**
 * What a supergroup lets its members do, by the Bot API's `ChatPermissions` names and in the order
 * the official Bot API server's `json_store_permissions` shows them.
 */
export const CHAT_PERMISSIONS = [
  'can_send_messages',
  'can_send_audios',
  'can_send_documents',
  'can_send_photos',
  'can_send_videos',
  'can_send_video_notes',
  'can_send_voice_notes',
  'can_send_polls',
  'can_send_other_messages',
  'can_add_web_page_previews',
  'can_react_to_messages',
  'can_edit_tag',
  'can_change_info',
  'can_invite_users',
  'can_pin_messages',
  'can_manage_topics',
] as const;

/**
 * A permission a supergroup grants its members, by the Bot API's `ChatPermissions` name.
 * `can_send_media_messages`, which the Bot API derives from the media permissions, is none.
 */
export type ChatPermission = typeof CHAT_PERMISSIONS[number];

/**
 * The rights a supergroup's owner can grant an administrator, by the Bot API's names and in the
 * order the Bot API shows them.
 */
export const SUPERGROUP_ADMINISTRATOR_RIGHTS = [
  'can_manage_chat',
  'can_change_info',
  'can_delete_messages',
  'can_invite_users',
  'can_restrict_members',
  'can_pin_messages',
  'can_manage_topics',
  'can_promote_members',
  'can_manage_video_chats',
  'can_post_stories',
  'can_edit_stories',
  'can_delete_stories',
  'can_manage_tags',
  'can_send_welcome_messages',
] as const;

/**
 * A supergroup administrator right, by the Bot API's name. Any right includes `can_manage_chat`,
 * as on Telegram.
 */
export type SupergroupAdministratorRight = typeof SUPERGROUP_ADMINISTRATOR_RIGHTS[number];

/** The most characters of an administrator's custom title, counted by code point. */
export const MAX_CUSTOM_TITLE_LENGTH = 16;
