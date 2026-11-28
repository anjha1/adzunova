import {
  CreatorSearchQuery,
  CreatorSearchResult,
  CreatorCardData,
  SearchFacets,
} from './search-types';
import { getAllActiveSocialAccounts } from '../social/social-repository';
import { getLatestAudienceSnapshot } from '../social/metrics-store';
import { getRateCardItems } from '../rate-card/rate-card-repository';
import { getPublicProfileByCreatorId } from '../public-profile/public-profile-repository';
import { isStockPhotoUrl } from '../public-profile/formatters';
import { checkSelfDealing } from './self-dealing';

/**
 * SearchPort & Discovery Engine Implementation (L0 Launch Adapter)
 */

interface CacheEntry {
  result: CreatorSearchResult;
  expiresAt: number;
}

const queryCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds

export interface SearchPort {
  search(query: CreatorSearchQuery, workspaceId?: string): Promise<CreatorSearchResult>;
  getFacets(query: CreatorSearchQuery): Promise<SearchFacets>;
  getSimilarCreators(creatorId: string, limit?: number): Promise<CreatorCardData[]>;
}

export function encodeCursor(item: { id: string; sortVal: any }): string {
  return Buffer.from(JSON.stringify(item)).toString('base64url');
}

export function decodeCursor(cursor: string): { id: string; sortVal: any } | null {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Calculates Best Match Score with transparent breakdown.
 * Returns null score when no search or targeting criteria are provided by the brand.
 */
export function calculateBestMatchScore(
  creator: {
    category?: string;
    engagementRate: number | null;
    share18Plus?: number | null;
    startingPriceMinor?: number | null;
  },
  query: CreatorSearchQuery
): { score: number | null; explanation: string } {
  const hasQueryCriteria = Boolean(
    (query.query && query.query.trim().length > 0) ||
    query.category ||
    query.budgetAmount ||
    query.minBudget ||
    query.maxBudget ||
    (query.deliverableFormat && query.deliverableFormat !== 'ANY') ||
    query.minEngagementRate ||
    query.min18PlusShare ||
    query.audienceCountry
  );

  if (!hasQueryCriteria) {
    return { score: null, explanation: '' };
  }

  let score = 50; // Base score when user explicitly searches
  const reasons: string[] = [];

  // 1. Niche / Category Match (+25)
  if (query.category) {
    if (creator.category && creator.category.toLowerCase() === query.category.toLowerCase()) {
      score += 25;
      reasons.push(`Exact ${creator.category} niche match`);
    } else {
      score -= 10;
    }
  }

  // 2. Engagement Rate Quality (+15)
  if (creator.engagementRate !== null && creator.engagementRate !== undefined) {
    if (creator.engagementRate >= 3.5) {
      score += 15;
      reasons.push(`High verified engagement (${creator.engagementRate}%)`);
    } else if (creator.engagementRate >= 2.0) {
      score += 10;
      reasons.push(`Healthy engagement (${creator.engagementRate}%)`);
    }
  }

  // 3. Audience 18+ Quality (+10)
  if (creator.share18Plus && creator.share18Plus >= 80) {
    score += 10;
    reasons.push(`High 18+ audience (${creator.share18Plus}%)`);
  }

  // Cap between 10 and 99
  const finalScore = Math.min(99, Math.max(10, score));
  const explanation = reasons.length > 0 ? reasons.join(' · ') : 'Matching search criteria';

  return { score: finalScore, explanation };
}

export class CreatorSearchEngine implements SearchPort {
  async search(query: CreatorSearchQuery, workspaceId?: string): Promise<CreatorSearchResult> {
    const startTime = Date.now();
    const limit = Math.min(Math.max(1, query.limit || 20), 50); // Scraping defense cap: max 50

    // Cache lookup
    const cacheKey = JSON.stringify({ ...query, cursor: query.cursor || null });
    const cached = queryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.result,
        queryMeta: { ...cached.result.queryMeta, cached: true, tookMs: Date.now() - startTime },
      };
    }

    // 1. Fetch real active accounts from social repository and group by creator_id
    const accounts = await getAllActiveSocialAccounts(200);

    const candidateCards: CreatorCardData[] = [];

    // Facet accumulators
    const facets: SearchFacets = {
      platforms: { instagram: 0, youtube: 0 },
      categories: {},
      followerBands: {
        under10k: 0,
        k10to50k: 0,
        k50to200k: 0,
        k200kto1m: 0,
        over1m: 0,
      },
      audienceCountries: {},
    };

    const accountsByCreator = new Map<string, typeof accounts>();
    for (const acc of accounts) {
      if (acc.status !== 'ACTIVE') continue;
      const list = accountsByCreator.get(acc.creator_id) || [];
      list.push(acc);
      accountsByCreator.set(acc.creator_id, list);
    }

    for (const [creatorId, creatorAccounts] of accountsByCreator.entries()) {
      // System-created, fixture or demo creators are strictly ineligible for discovery
      if (
        creatorId.startsWith('creator_') ||
        creatorId.startsWith('seed_') ||
        creatorId.startsWith('demo_') ||
        creatorId.startsWith('test_')
      ) {
        continue;
      }

      // Self-dealing guard: Brand workspace members cannot discover or contract their own creator identity
      if (query.requestingUserId) {
        const selfCheck = await checkSelfDealing({
          requestingUserId: query.requestingUserId,
          creatorId,
        });
        if (!selfCheck.allowed) {
          continue;
        }
      }

      // Platform filter
      const matchingAccounts =
        query.platform && query.platform !== 'all'
          ? creatorAccounts.filter((a) => a.provider === query.platform)
          : creatorAccounts;

      if (matchingAccounts.length === 0) continue;

      // Track platform facets (once per provider connected by this creator)
      for (const acc of creatorAccounts) {
        facets.platforms[acc.provider] = (facets.platforms[acc.provider] || 0) + 1;
      }

      // Public profile lookup by authentic creatorId
      const profile = await getPublicProfileByCreatorId(creatorId).catch(() => null);

      // Only published creator profiles are discoverable to brands
      if (!profile || !profile.isPublished) {
        continue;
      }

      // Sort accounts so the highest-reach account is primary
      const sortedAccounts = [...matchingAccounts].sort(
        (a, b) => Number(b.followers_count || 0) - Number(a.followers_count || 0)
      );
      const primaryAcc = sortedAccounts[0];

      const allHiddenSubs = sortedAccounts.every(
        (a) => a.provider === 'youtube' && Boolean(a.capabilities?.hiddenSubscriberCount)
      );
      const totalFollowers = sortedAccounts.reduce(
        (sum, a) => sum + Number(a.followers_count || 0),
        0
      );

      // Hidden subscriber counts are excluded from subscriber-range filters, never guessed
      if (allHiddenSubs && (query.minFollowers !== undefined || query.maxFollowers !== undefined)) {
        continue;
      }

      // Track follower/subscriber band facet (exclude hidden counts)
      if (!allHiddenSubs) {
        if (totalFollowers < 10000) facets.followerBands.under10k++;
        else if (totalFollowers < 50000) facets.followerBands.k10to50k++;
        else if (totalFollowers < 200000) facets.followerBands.k50to200k++;
        else if (totalFollowers < 1000000) facets.followerBands.k200kto1m++;
        else facets.followerBands.over1m++;
      }

      // Filter by followers / subscribers
      if (query.minFollowers !== undefined && totalFollowers < query.minFollowers) continue;
      if (query.maxFollowers !== undefined && totalFollowers > query.maxFollowers) continue;

      // Demographic snapshot: prefer the first account with a real snapshot (usually Instagram)
      let snapshot = null;
      for (const acc of sortedAccounts) {
        const snap = await getLatestAudienceSnapshot(acc.id);
        if (snap) {
          snapshot = snap;
          break;
        }
      }

      // EXCLUSION RULE: If demographic filters are set, creators without real snapshots are excluded
      if (query.min18PlusShare !== undefined) {
        if (!snapshot || snapshot.share_18_plus < query.min18PlusShare) continue;
      }
      if (query.max1317Share !== undefined) {
        if (!snapshot || snapshot.share_13_17 > query.max1317Share) continue;
      }
      if (query.audienceCountry) {
        if (!snapshot || snapshot.top_country !== query.audienceCountry.toUpperCase()) continue;
      }

      if (snapshot?.top_country) {
        facets.audienceCountries[snapshot.top_country] =
          (facets.audienceCountries[snapshot.top_country] || 0) + 1;
      }

      const category = profile.tags?.[0] || 'Uncategorized';
      facets.categories[category] = (facets.categories[category] || 0) + 1;

      if (query.category && category.toLowerCase() !== query.category.toLowerCase()) {
        continue;
      }

      // Free text search across all connected handles + profile
      if (query.query && query.query.trim()) {
        const q = query.query.trim().toLowerCase();
        const handleMatch = sortedAccounts.some((a) => a.username.toLowerCase().includes(q));
        const textMatch =
          handleMatch ||
          (profile.slug || '').toLowerCase().includes(q) ||
          (profile.displayName || '').toLowerCase().includes(q) ||
          (profile.bio || '').toLowerCase().includes(q) ||
          category.toLowerCase().includes(q);

        if (!textMatch) continue;
      }

      // Rate card & pricing (authentic only - zero synthetic items)
      const rateItems = await getRateCardItems(creatorId, { status: 'ACTIVE' }).catch(() => []);
      const visibleItems = rateItems.filter((i) => i.visibleToBrands);

      let startingPriceMinor: number | null = null;
      const deliverables: string[] = [];

      if (visibleItems.length > 0) {
        const validPrices = visibleItems.map((i) => i.price).filter((p): p is number => p !== null && p > 0);
        if (validPrices.length > 0) {
          const minPrice = Math.min(...validPrices);
          startingPriceMinor = Math.round(minPrice * 100);
        }
        deliverables.push(...Array.from(new Set(visibleItems.map((i) => i.contentFormat))));
      }

      // Deliverable Format Filter
      if (query.deliverableFormat && query.deliverableFormat !== 'ANY') {
        const hasFormat = deliverables.some(
          (d) => d.toUpperCase() === query.deliverableFormat?.toUpperCase()
        );
        if (!hasFormat) continue;
      }

      // Budget-First Search: total campaign budget ceiling
      if (query.budgetAmount !== undefined && query.budgetAmount > 0) {
        if (startingPriceMinor === null) continue;
        const platformFeeRate = 0.10; // 10% platform fee
        const effectiveMaxDeliverableRupees = query.budgetAmount / (1 + platformFeeRate * 1.18);
        if (startingPriceMinor / 100 > effectiveMaxDeliverableRupees) {
          continue;
        }
      }

      // Direct min/max budget filter
      if (query.minBudget !== undefined) {
        if (startingPriceMinor === null || startingPriceMinor / 100 < query.minBudget) continue;
      }
      if (query.maxBudget !== undefined) {
        if (startingPriceMinor === null || startingPriceMinor / 100 > query.maxBudget) continue;
      }

      // Authentic engagement calculation (null if insufficient metrics)
      const engagementRate: number | null =
        sortedAccounts
          .map((a) => (a as any).engagement_rate ?? (a as any).engagementRate ?? null)
          .find((val) => val !== null) ?? null;

      if (query.minEngagementRate !== undefined) {
        if (engagementRate === null || engagementRate < query.minEngagementRate) continue;
      }

      const hasInstagram = sortedAccounts.some((a) => a.provider === 'instagram');
      const hasYouTube = sortedAccounts.some((a) => a.provider === 'youtube');

      const verifiedBadgeText =
        hasInstagram && hasYouTube
          ? 'Verified via Instagram & YouTube API'
          : hasYouTube
            ? 'Verified via YouTube API'
            : 'Verified via Instagram API';

      // Format date honest string
      const latestSyncDate = sortedAccounts
        .map((a) => (a.last_synced_at ? new Date(a.last_synced_at).getTime() : 0))
        .reduce((max, t) => Math.max(max, t), 0);
      const dateStr = latestSyncDate > 0
        ? new Date(latestSyncDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        : null;
      const sourceNote = hasInstagram && hasYouTube
        ? 'Meta & YouTube API'
        : hasYouTube
          ? 'YouTube API'
          : 'Meta estimate';
      const dataAsOfText = dateStr
        ? `Data as of ${dateStr} (${sourceNote})`
        : `${sourceNote} Connected`;

      const matchInfo = calculateBestMatchScore(
        {
          category,
          engagementRate,
          share18Plus: snapshot?.share_18_plus ?? null,
          startingPriceMinor,
        },
        query
      );

      const locationStr = profile.location || '';
      const city = locationStr.includes(',') ? locationStr.split(',')[0].trim() : (locationStr || undefined);
      const country = locationStr.includes(',') ? locationStr.split(',')[1].trim() : (locationStr || 'India');

      const cleanHandle = (u: string) => `@${String(u || '').trim().replace(/^@+/, '')}`;
      const connectedPlatforms = sortedAccounts.map((acc) => ({
        platform: acc.provider,
        handle: cleanHandle(acc.username),
        followersCount: Number(acc.followers_count || 0),
        views24h:
          (acc as any).views_sample !== undefined && (acc as any).views_sample !== null
            ? Number((acc as any).views_sample)
            : undefined,
        mediaCount: Number(acc.media_count || 0),
      }));

      const totalMediaCount = sortedAccounts.reduce((sum, a) => sum + Number(a.media_count || 0), 0);
      const primaryViews24h = sortedAccounts
        .map((a) => (a as any).views_sample)
        .find((v) => v !== undefined && v !== null);

      candidateCards.push({
        creatorId,
        slug: profile.slug,
        displayName: profile.displayName || primaryAcc.username,
        avatarUrl: isStockPhotoUrl(profile.avatarUrl) ? null : (profile.avatarUrl || primaryAcc.profile_picture_url || null),
        bio: profile.bio || undefined,
        category,
        country,
        city,
        primaryPlatform: primaryAcc.provider,
        handle: cleanHandle(primaryAcc.username),
        followersCount: totalFollowers,
        views24h: primaryViews24h !== undefined ? Number(primaryViews24h) : undefined,
        mediaCount: totalMediaCount,
        connectedPlatforms,
        engagementRate,
        verifiedStatus: 'VERIFIED',
        verifiedBadgeText,
        dataAsOfText,
        audienceMetrics: snapshot
          ? {
              hasSnapshot: true,
              share18Plus: snapshot.share_18_plus,
              share1317: snapshot.share_13_17,
              topCountry: snapshot.top_country,
              computedAt: snapshot.computedAt,
            }
          : undefined,
        startingPriceMinor,
        currency: 'INR',
        availableDeliverables: deliverables,
        matchScore: matchInfo.score,
        matchExplanation: matchInfo.explanation,
      });
    }

    // 2. Sorting
    const sortBy = query.sortBy || 'best_match';
    candidateCards.sort((a, b) => {
      if (sortBy === 'followers_desc') {
        return b.followersCount - a.followersCount;
      }
      if (sortBy === 'price_asc') {
        return (a.startingPriceMinor || 0) - (b.startingPriceMinor || 0);
      }
      if (sortBy === 'price_desc') {
        return (b.startingPriceMinor || 0) - (a.startingPriceMinor || 0);
      }
      if (sortBy === 'engagement_desc') {
        return (b.engagementRate || 0) - (a.engagementRate || 0);
      }
      // default: best_match
      return (b.matchScore || 0) - (a.matchScore || 0);
    });

    // 3. Cursor pagination
    let startIndex = 0;
    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      if (decoded) {
        const foundIdx = candidateCards.findIndex((c) => c.creatorId === decoded.id);
        if (foundIdx !== -1) {
          startIndex = foundIdx + 1;
        }
      }
    }

    const pagedItems = candidateCards.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < candidateCards.length;
    const nextCursor =
      hasMore && pagedItems.length > 0
        ? encodeCursor({
            id: pagedItems[pagedItems.length - 1].creatorId,
            sortVal: pagedItems[pagedItems.length - 1].matchScore,
          })
        : undefined;

    const result: CreatorSearchResult = {
      items: pagedItems,
      nextCursor,
      hasMore,
      totalCount: candidateCards.length,
      facets,
      queryMeta: {
        tookMs: Date.now() - startTime,
        cached: false,
        budgetEvaluated: Boolean(query.budgetAmount),
        effectiveBudgetMinor: query.budgetAmount ? query.budgetAmount * 100 : undefined,
      },
    };

    // Cache save
    queryCache.set(cacheKey, { result, expiresAt: Date.now() + CACHE_TTL_MS });

    return result;
  }

  async getFacets(query: CreatorSearchQuery): Promise<SearchFacets> {
    const res = await this.search(query);
    return res.facets;
  }

  async getSimilarCreators(creatorId: string, limit = 4): Promise<CreatorCardData[]> {
    const all = await this.search({ limit: 20 });
    const target = all.items.find((c) => c.creatorId === creatorId);
    if (!target) return all.items.slice(0, limit);

    return all.items
      .filter((c) => c.creatorId !== creatorId)
      .sort((a, b) => {
        const catMatchA = a.category === target.category ? 1 : 0;
        const catMatchB = b.category === target.category ? 1 : 0;
        return catMatchB - catMatchA;
      })
      .slice(0, limit);
  }
}

export const creatorSearchEngine = new CreatorSearchEngine();
