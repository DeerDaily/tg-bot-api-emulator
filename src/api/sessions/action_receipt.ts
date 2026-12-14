/**
 * Captures and writes the action receipts that successful control actions answer with, as
 * `src/api/contracts/action_receipts.ts` describes them.
 */
import {
  ACTION_RECEIPT_ACTIVITY_POSITION_HEADER,
  ACTION_RECEIPT_SESSION_ID_HEADER,
} from '../contracts/action_receipts.ts';
import type { EmulationSession } from '../../session/emulation_session.ts';

/** A session as a receipt reads it: its ID and the head of its bot activity log. */
type ReceiptSession = Pick<EmulationSession, 'id'> & {
  readonly botActivity: Pick<EmulationSession['botActivity'], 'getHeadPosition'>;
};

/** A session's ID and a position of its bot activity log that an action's effects all follow. */
export interface ActionReceipt {
  readonly sessionId: string;
  readonly activityPosition: number;
}

/**
 * The receipt of an action that is about to execute in `session`: the head of its log as it is.
 *
 * Capture it in the same synchronous step as the action executes, before the action changes
 * anything. Nothing can then be recorded in between, so the receipt is the head at the action's
 * start, and every entry the action causes, even one recorded before its response is sent, comes
 * after it. A transaction is never open between synchronous steps, so the head read here holds
 * only published entries.
 */
export function captureActionReceipt(session: ReceiptSession): ActionReceipt {
  return { sessionId: session.id, activityPosition: session.botActivity.getHeadPosition() };
}

/** The receipt of the session an action created, whose log has no entry yet. */
export function createdSessionReceipt(sessionId: string): ActionReceipt {
  return { sessionId, activityPosition: 0 };
}

/** The headers that carry a receipt. */
export function writeActionReceiptHeaders(receipt: ActionReceipt): Record<string, string> {
  return {
    [ACTION_RECEIPT_SESSION_ID_HEADER]: receipt.sessionId,
    [ACTION_RECEIPT_ACTIVITY_POSITION_HEADER]: String(receipt.activityPosition),
  };
}
