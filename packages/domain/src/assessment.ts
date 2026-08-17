import type { AssessmentOccurrenceMode, StudentResultState } from '@edutrack/shared';

/**
 * Phase 5.1 - assessment instance and student-result domain rules
 * (roadmap §11.2-§11.3). Pure functions only: occurrence limits, instance
 * numbering, label generation, state/value coherence and close eligibility.
 * Official arithmetic stays out of this module (Phase 6 engine); this module
 * owns the persistence boundary rules for instances and results.
 */

// ---------------------------------------------------------------------------
// Instance occurrence rules (roadmap §11.2)
// ---------------------------------------------------------------------------

/**
 * The next instance number for a repeatable type is existing + 1, and creation
 * is only allowed while it stays within the configured [min, max] window.
 * A repeatable type with min = 0 may exist with zero instances.
 */
export function nextInstanceNumber(
  occurrenceMode: AssessmentOccurrenceMode,
  existingCount: number
): number {
  if (occurrenceMode === 'SINGLE') {
    return 1;
  }
  return existingCount + 1;
}

export type InstanceCreationVerdict =
  | { ok: true; instanceNumber: number }
  | {
      ok: false;
      reason: 'SINGLE_ALREADY_EXISTS' | 'BELOW_MINIMUM_REQUIRED' | 'MAXIMUM_REACHED';
      currentCount: number;
      minOccurrences: number;
      maxOccurrences: number;
    };

/**
 * Whether a new instance may be created for the type given the number of
 * existing live instances. SINGLE allows exactly one; REPEATABLE allows any
 * count within [min, max]. The min bound is advisory for creation (a type
 * with min = 2 may still be created one at a time); the completeness engine
 * (11.6) enforces the final minimum.
 */
export function canCreateInstance(input: {
  occurrenceMode: AssessmentOccurrenceMode;
  existingCount: number;
  minOccurrences: number;
  maxOccurrences: number;
}): InstanceCreationVerdict {
  const { occurrenceMode, existingCount, minOccurrences, maxOccurrences } = input;

  if (occurrenceMode === 'SINGLE') {
    if (existingCount >= 1) {
      return {
        ok: false,
        reason: 'SINGLE_ALREADY_EXISTS',
        currentCount: existingCount,
        minOccurrences,
        maxOccurrences,
      };
    }
    return { ok: true, instanceNumber: 1 };
  }

  if (existingCount >= maxOccurrences) {
    return {
      ok: false,
      reason: 'MAXIMUM_REACHED',
      currentCount: existingCount,
      minOccurrences,
      maxOccurrences,
    };
  }

  return { ok: true, instanceNumber: existingCount + 1 };
}

/**
 * "Devoir 1", "Devoir 2", "Composition" - labels are configuration; only the
 * numbering is ours. REPEATABLE instances are numbered from 1 (a school enters
 * Devoir 1, Devoir 2...); a SINGLE instance carries no number ("Composition").
 */
export function instanceLabel(
  occurrenceMode: AssessmentOccurrenceMode,
  shortName: string,
  instanceNumber: number
): string {
  if (occurrenceMode === 'SINGLE') {
    return shortName;
  }
  return `${shortName} ${String(instanceNumber)}`;
}

// ---------------------------------------------------------------------------
// Close rules (roadmap §11.2): closing an instance with marks needs a reason
// ---------------------------------------------------------------------------

export function canCloseInstance(input: {
  hasMarks: boolean;
  reason: string | undefined;
}): { ok: true } | { ok: false; reason: 'REASON_REQUIRED' } {
  if (input.hasMarks && !input.reason?.trim()) {
    return { ok: false, reason: 'REASON_REQUIRED' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Student result state/value coherence (roadmap §11.3, AGENTS.md §9.1)
// ---------------------------------------------------------------------------

/**
 * A result row is coherent when:
 * - GRADED always carries a value (zero is a valid grade, never missing);
 * - every other state carries no value (missing/absent/excused are not marks).
 */
export function isCoherentResultRow(input: {
  state: StudentResultState;
  resultHundredths: number | null;
}): boolean {
  if (input.state === 'GRADED') {
    return input.resultHundredths !== null;
  }
  return input.resultHundredths === null;
}

export type ResultRowVerdict =
  { ok: true } | { ok: false; reason: 'GRADED_REQUIRES_VALUE' | 'NON_GRADED_HAS_VALUE' };

export function validateResultRow(input: {
  state: StudentResultState;
  resultHundredths: number | null;
}): ResultRowVerdict {
  if (!isCoherentResultRow(input)) {
    return {
      ok: false,
      reason: input.state === 'GRADED' ? 'GRADED_REQUIRES_VALUE' : 'NON_GRADED_HAS_VALUE',
    };
  }
  return { ok: true };
}
