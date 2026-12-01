/**
 * creator-indexability.ts
 * Quality & DPDP consent gate for /c/[slug] public creator profiles (Phase 4 & Phase 8).
 */

export interface CreatorIndexabilityInput {
  isPublished: boolean;
  allowIndexing: boolean;
  hasVerifiedSocial: boolean;
  hasAvatar: boolean;
  bioLength: number;
  categoryCount: number;
}

export interface CreatorIndexabilityResult {
  indexable: boolean;
  score: number;
  reasons: string[];
}

export function evaluateCreatorProfileIndexability(
  input: CreatorIndexabilityInput
): CreatorIndexabilityResult {
  const reasons: string[] = [];
  let score = 0;

  if (!input.isPublished) reasons.push('Profile is not published');
  else score += 25;

  if (!input.allowIndexing) reasons.push('Creator opted out of search indexing (DPDP consent)');
  else score += 25;

  if (!input.hasVerifiedSocial) reasons.push('No API-verified social account');
  else score += 25;

  if (input.hasAvatar) score += 10;
  else reasons.push('Missing profile avatar');

  if (input.bioLength >= 20) score += 10;
  else reasons.push('Bio below 20-character quality threshold');

  if (input.categoryCount >= 1) score += 5;

  const indexable =
    input.isPublished &&
    input.allowIndexing &&
    input.hasVerifiedSocial &&
    input.bioLength >= 20;

  return { indexable, score, reasons };
}
