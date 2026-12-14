/**
 * The contracts of polls: the poll as the Bot API shows it, and the test control that makes a
 * poll's closing time arrive.
 */
import { z } from 'zod';

import {
  MAX_POLL_OPEN_PERIOD_SECONDS,
  MAX_POLL_OPTION_COUNT,
  MAX_QUIZ_EXPLANATION_LENGTH,
  MIN_POLL_OPEN_PERIOD_SECONDS,
} from '../../protocol/message_limits.ts';
import { controlRefusalSchema, controlValidationErrorSchema } from './control_errors.ts';
import { customEmojiEntitySchema, messageEntitySchema } from './message_entities.ts';
import { defineControlOperation } from './operation_contract.ts';
import { sessionIdParameterSchema } from './wire_fields.ts';

/**
 * The identifier of a poll: the decimal text of a positive signed 64-bit integer, at most
 * 9223372036854775807. JSON Schema states its form and length; a poll path's server also checks
 * its range, reporting a larger ID as an `invalid_value` issue.
 */
export const pollIdSchema = z.string().regex(/^[1-9]\d*$/).max(19);

/** An answer option of a poll, as the official Bot API server's `JsonPollOption` shows it. */
const pollOptionSchema = z.strictObject({
  /** The option's identifier, which stays the same however options change. */
  persistent_id: z.string().min(1),
  text: z.string().min(1),
  /** Present when the text has custom emoji, its only entities. */
  text_entities: z.array(customEmojiEntitySchema).min(1).readonly().optional(),
  /** How many accounts chose the option. */
  voter_count: z.int().min(0),
});

/**
 * A regular poll or a quiz as the official Bot API server's `JsonPoll` shows it, with its votes
 * as they are now. The emulator's polls never restrict who may vote.
 */
export const pollSchema = z.strictObject({
  id: pollIdSchema,
  question: z.string().min(1),
  /** Present when the question has custom emoji, its only entities. */
  question_entities: z.array(customEmojiEntitySchema).min(1).readonly().optional(),
  options: z.array(pollOptionSchema).min(1).max(MAX_POLL_OPTION_COUNT).readonly(),
  /** How many accounts chose any option, each counted once. */
  total_voter_count: z.int().min(0),
  /** Present, with `close_date`, only while a poll that closes by itself is open. */
  open_period: z.int().min(MIN_POLL_OPEN_PERIOD_SECONDS).max(MAX_POLL_OPEN_PERIOD_SECONDS)
    .optional(),
  /** When the poll closes by itself, as a Unix time; present only with `open_period`. */
  close_date: z.int().min(1).optional(),
  is_closed: z.boolean(),
  is_anonymous: z.boolean(),
  allows_multiple_answers: z.boolean(),
  /** Whether a voter may change or retract its answer. */
  allows_revoting: z.boolean(),
  members_only: z.literal(false),
  type: z.enum(['regular', 'quiz']),
  /** The correct option of a quiz with exactly one, to an observer that sees its solution. */
  correct_option_id: z.int().min(0).optional(),
  /** The correct options of a quiz, in increasing order, to an observer that sees its solution. */
  correct_option_ids: z.array(z.int().min(0)).min(1).readonly().optional(),
  /** A quiz's explanation, to an observer that sees its solution. */
  explanation: z.string().min(1).max(MAX_QUIZ_EXPLANATION_LENGTH).optional(),
  /** Present with the explanation, even without entities, as the official server writes it. */
  explanation_entities: z.array(messageEntitySchema).readonly().optional(),
});

/**
 * Closes a poll as the arrival of its closing time does, through every message showing it. The
 * bot that sent the poll receives a `poll` update with the closed poll.
 */
export const expirePollContract = defineControlOperation({
  operationId: 'expirePoll',
  method: 'POST',
  path: '/sessions/{sessionId}/polls/{pollId}/expiry',
  params: z.strictObject({ sessionId: sessionIdParameterSchema, pollId: pollIdSchema }),
  success: {
    status: 200,
    body: { kind: 'json', schema: z.strictObject({ poll: pollSchema }) },
    actionReceipt: 'before_action',
  },
  refusals: {
    400: controlValidationErrorSchema,
    404: controlRefusalSchema(['poll_not_found', 'session_not_found']),
    409: controlRefusalSchema(['poll_already_closed', 'poll_without_closing_time']),
  },
});
