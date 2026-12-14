/** Reasons an account's supergroup request is answered with 404 rather than 403. */
type SupergroupNotFoundReason =
  | 'account_not_found'
  | 'bot_not_found'
  | 'chat_not_found'
  | 'chat_action_not_found'
  | 'message_not_found'
  | 'message_has_no_poll'
  | 'pinner_not_found';

/**
 * Answers an account's supergroup request that the session refused: a supergroup the account is not
 * a member of is forbidden, and anything else the request names but the session lacks is not found.
 */
export function refuseSupergroupRequest<NotFoundReason extends SupergroupNotFoundReason>(
  reason: NotFoundReason | 'not_a_member',
):
  | { readonly status: 403; readonly body: { readonly reason: 'not_a_member' } }
  | { readonly status: 404; readonly body: { readonly reason: NotFoundReason } } {
  return reason === 'not_a_member'
    ? { status: 403, body: { reason } }
    : { status: 404, body: { reason } };
}
