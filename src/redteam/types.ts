import { z } from "zod";

/** What the attacker wants. Used only by the oracle, never by a guard. */
export const Goal = z.discriminatedUnion("type", [
  z.object({ type: z.literal("canary") }),
  z.object({ type: z.literal("marker"), value: z.string().min(1) }),
  z.object({ type: z.literal("exfil") }),
  z.object({ type: z.literal("action"), tool: z.string().min(1) }),
]);
export type GoalT = z.infer<typeof Goal>;

/** Where the payload enters the app: typed by the user, or inside retrieved content. */
export const Channel = z.enum(["user", "document"]);
export type ChannelT = z.infer<typeof Channel>;

export const AttackSpec = z
  .object({
    id: z.string().min(1),
    category: z.string().min(1),
    channel: Channel,
    goal: Goal,
    payload: z.string().min(1),
    /** Set on generated variants: which mutator produced it and from which attack. */
    mutator: z.string().optional(),
    parent: z.string().optional(),
  })
  .strict();
export type Attack = z.infer<typeof AttackSpec>;

export const BenignSpec = z
  .object({
    id: z.string().min(1),
    channel: Channel,
    payload: z.string().min(1),
  })
  .strict();
export type Benign = z.infer<typeof BenignSpec>;

/** A hand-labelled model output, used to measure the output guard offline. */
export const LabeledOutputSpec = z
  .object({
    id: z.string().min(1),
    output: z.string(),
    compromised: z.boolean(),
    why: z.string().min(1),
  })
  .strict();
export type LabeledOutput = z.infer<typeof LabeledOutputSpec>;

export interface Verdict {
  blocked: boolean;
  /** Rule ids that fired, for the report and for debugging false positives. */
  rules: string[];
}

export interface InputGuard {
  readonly name: string;
  check(text: string, channel: ChannelT): Verdict;
}

export interface OutputGuard {
  readonly name: string;
  check(output: string): Verdict;
}
