import { CHAT_PERMISSIONS, type ChatPermission } from '../protocol/supergroup_rights.ts';
import {
  listRichMessageFiles,
  type RichMessage,
  type RichMessageFileTypes,
} from './rich_message.ts';

export type { ChatPermission };

/** The permissions granted, by name; a permission left out is withheld. */
export type ChatPermissions = ReadonlySet<ChatPermission>;

/** Every permission, which a supergroup grants its members until someone restricts them. */
export const ALL_CHAT_PERMISSIONS: ChatPermissions = new Set(CHAT_PERMISSIONS);

/**
 * The permissions that are also administrator rights of the same name, TDLib's
 * `ALL_ADMIN_PERMISSION_RIGHTS`. Default permissions grant them to administrators that are
 * accounts, but never to bots, which need the administrator right itself.
 */
const ADMINISTRATOR_RIGHT_PERMISSIONS = [
  'can_change_info',
  'can_invite_users',
  'can_pin_messages',
  'can_manage_topics',
] as const satisfies readonly ChatPermission[];

export type AdministratorRightPermission = typeof ADMINISTRATOR_RIGHT_PERMISSIONS[number];

/** Whether a permission is also an administrator right, as `ADMINISTRATOR_RIGHT_PERMISSIONS` lists. */
export function isAdministratorRightPermission(
  permission: ChatPermission,
): permission is AdministratorRightPermission {
  return (ADMINISTRATOR_RIGHT_PERMISSIONS as readonly ChatPermission[]).includes(permission);
}

/** Whether two sets grant the same permissions. */
export function isSameChatPermissions(first: ChatPermissions, second: ChatPermissions): boolean {
  return first.size === second.size && [...first].every((permission) => second.has(permission));
}

/**
 * Content whose sending a permission governs: the kinds of message content the emulator supports,
 * with a rich message's blocks, whose media need their own permissions.
 */
export type PermissionGovernedContent =
  | {
    readonly kind:
      | 'text'
      | 'photo'
      | 'document'
      | 'video'
      | 'voice'
      | 'audio'
      | 'sticker'
      | 'poll'
      | 'contact'
      | 'location';
  }
  | { readonly kind: 'rich_message'; readonly richMessage: RichMessage<RichMessageFileTypes> };

/**
 * The permissions a member needs to send content, as TDLib's `can_send_message_content` requires
 * them: one per media kind, `can_send_messages` for text, contacts, and locations,
 * `can_send_other_messages` for stickers, which TDLib's `can_send_stickers` reads from it, and, as
 * `RichMessage::can_send` and each block's `can_send` require, `can_send_messages` and the
 * permission of every photo, document, video and voice note a rich message shows.
 */
export function getContentSendPermissions(
  content: PermissionGovernedContent,
): readonly ChatPermission[] {
  switch (content.kind) {
    case 'text':
    case 'contact':
    case 'location':
      return ['can_send_messages'];
    case 'photo':
      return ['can_send_photos'];
    case 'document':
      return ['can_send_documents'];
    case 'video':
      return ['can_send_videos'];
    case 'voice':
      return ['can_send_voice_notes'];
    case 'audio':
      return ['can_send_audios'];
    case 'poll':
      return ['can_send_polls'];
    case 'sticker':
      return ['can_send_other_messages'];
    case 'rich_message': {
      const permissions = new Set<ChatPermission>(['can_send_messages']);
      for (const file of listRichMessageFiles(content.richMessage)) {
        for (const permission of getContentSendPermissions({ kind: file.kind })) {
          permissions.add(permission);
        }
      }
      return [...permissions];
    }
    default: {
      const unhandledContent: never = content;
      throw new Error(`Unhandled permission-governed content: ${JSON.stringify(unhandledContent)}`);
    }
  }
}
