import type { ProposalKind, RecordedReply, TurnExpect, TurnSpec } from '../types';

export function turn(
  user: string,
  message: string,
  expect: TurnExpect = {},
  extra: Partial<Omit<RecordedReply, 'message'>> = {},
): TurnSpec {
  return { user, reply: { message, ...extra }, expect };
}

/** Ход, где консультант предлагает правку или шаг. */
export function withProposal(
  user: string,
  message: string,
  kind: ProposalKind,
  expect: TurnExpect = {},
  extra: Partial<Omit<RecordedReply, 'message' | 'proposals'>> = {},
): TurnSpec {
  return turn(
    user,
    message,
    { proposal: 'required', proposalKinds: [kind], ...expect },
    {
      proposals: [kind],
      ...extra,
    },
  );
}
