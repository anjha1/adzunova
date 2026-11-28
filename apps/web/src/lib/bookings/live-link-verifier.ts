import {
  getSocialAccountsByCreatorId,
  getSocialCredentialByAccountId,
} from '../social/social-repository';
import { decryptToken } from '../social/security/encryption';
import { getValidYouTubeAccessToken } from '../social/youtube-token-service';

export interface ParsedLiveLink {
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'OTHER';
  extractedMediaId: string | null;
  normalizedUrl: string;
}

export interface LiveLinkVerificationOutput {
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'OTHER';
  submittedUrl: string;
  extractedMediaId: string | null;
  status: 'VERIFIED' | 'MANUAL_REVIEW_REQUIRED';
  verificationSource: 'YOUTUBE_DATA_API' | 'INSTAGRAM_GRAPH_API' | 'UNAVAILABLE';
  evidence: Record<string, unknown>;
}

export function parseLivePostUrl(rawUrl: string): ParsedLiveLink {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid live link URL');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Live link must use http or https protocol');
  }

  const host = url.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0] || null;
    return { platform: 'YOUTUBE', extractedMediaId: id, normalizedUrl: url.toString() };
  }
  if (host.endsWith('youtube.com')) {
    const vParam = url.searchParams.get('v');
    if (vParam) {
      return { platform: 'YOUTUBE', extractedMediaId: vParam, normalizedUrl: url.toString() };
    }
    const shortsMatch = url.pathname.match(/^\/shorts\/([A-Za-z0-9_-]+)/);
    if (shortsMatch) {
      return { platform: 'YOUTUBE', extractedMediaId: shortsMatch[1], normalizedUrl: url.toString() };
    }
    return { platform: 'YOUTUBE', extractedMediaId: null, normalizedUrl: url.toString() };
  }

  if (host.endsWith('instagram.com')) {
    const igMatch = url.pathname.match(/^\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/);
    return {
      platform: 'INSTAGRAM',
      extractedMediaId: igMatch ? igMatch[1] : null,
      normalizedUrl: url.toString(),
    };
  }

  return { platform: 'OTHER', extractedMediaId: null, normalizedUrl: url.toString() };
}

export async function verifyCreatorLiveLink(params: {
  creatorId: string;
  submittedUrl: string;
  fetchImpl?: typeof fetch;
  youtubeAccessTokenOverride?: string;
  instagramAccessTokenOverride?: string;
}): Promise<LiveLinkVerificationOutput> {
  const parsed = parseLivePostUrl(params.submittedUrl);
  const fetchFn = params.fetchImpl ?? fetch;

  if (parsed.platform === 'OTHER' || !parsed.extractedMediaId) {
    return {
      platform: parsed.platform,
      submittedUrl: parsed.normalizedUrl,
      extractedMediaId: parsed.extractedMediaId,
      status: 'MANUAL_REVIEW_REQUIRED',
      verificationSource: 'UNAVAILABLE',
      evidence: {
        reason: 'URL platform or media ID could not be automatically verified.',
      },
    };
  }

  const accounts = await getSocialAccountsByCreatorId(params.creatorId);

  if (parsed.platform === 'YOUTUBE') {
    const ytAccount = accounts.find((a) => a.provider === 'youtube' && a.status === 'ACTIVE');
    if (!ytAccount) {
      return {
        platform: 'YOUTUBE',
        submittedUrl: parsed.normalizedUrl,
        extractedMediaId: parsed.extractedMediaId,
        status: 'MANUAL_REVIEW_REQUIRED',
        verificationSource: 'UNAVAILABLE',
        evidence: { reason: 'No active connected YouTube channel found for creator.' },
      };
    }

    try {
      const accessToken =
        params.youtubeAccessTokenOverride ??
        (await getValidYouTubeAccessToken(ytAccount.id, params.creatorId));
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      apiUrl.searchParams.set('part', 'snippet,status');
      apiUrl.searchParams.set('id', parsed.extractedMediaId);

      const res = await fetchFn(apiUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) {
        return {
          platform: 'YOUTUBE',
          submittedUrl: parsed.normalizedUrl,
          extractedMediaId: parsed.extractedMediaId,
          status: 'MANUAL_REVIEW_REQUIRED',
          verificationSource: 'YOUTUBE_DATA_API',
          evidence: {
            reason: `YouTube Data API returned HTTP ${res.status}`,
            channelId: ytAccount.provider_user_id,
          },
        };
      }

      const data = (await res.json()) as {
        items?: Array<{
          id?: string;
          snippet?: { channelId?: string; title?: string; publishedAt?: string };
          status?: { privacyStatus?: string };
        }>;
      };
      const item = data.items?.[0];
      if (!item) {
        return {
          platform: 'YOUTUBE',
          submittedUrl: parsed.normalizedUrl,
          extractedMediaId: parsed.extractedMediaId,
          status: 'MANUAL_REVIEW_REQUIRED',
          verificationSource: 'YOUTUBE_DATA_API',
          evidence: { reason: 'Video not found in YouTube Data API response.' },
        };
      }

      const channelMatch = item.snippet?.channelId === ytAccount.provider_user_id;
      const isPublic = item.status?.privacyStatus === 'public';
      if (!channelMatch || !isPublic) {
        return {
          platform: 'YOUTUBE',
          submittedUrl: parsed.normalizedUrl,
          extractedMediaId: parsed.extractedMediaId,
          status: 'MANUAL_REVIEW_REQUIRED',
          verificationSource: 'YOUTUBE_DATA_API',
          evidence: {
            reason: !channelMatch
              ? 'Video channel does not match connected YouTube channel.'
              : `Video privacyStatus is ${item.status?.privacyStatus || 'unknown'}`,
            channelId: item.snippet?.channelId || null,
            privacyStatus: item.status?.privacyStatus || null,
          },
        };
      }

      return {
        platform: 'YOUTUBE',
        submittedUrl: parsed.normalizedUrl,
        extractedMediaId: parsed.extractedMediaId,
        status: 'VERIFIED',
        verificationSource: 'YOUTUBE_DATA_API',
        evidence: {
          videoId: item.id || parsed.extractedMediaId,
          channelId: item.snippet?.channelId,
          titleExcerpt: (item.snippet?.title || '').slice(0, 140),
          publishedAt: item.snippet?.publishedAt || null,
          privacyStatus: item.status?.privacyStatus,
        },
      };
    } catch (err) {
      return {
        platform: 'YOUTUBE',
        submittedUrl: parsed.normalizedUrl,
        extractedMediaId: parsed.extractedMediaId,
        status: 'MANUAL_REVIEW_REQUIRED',
        verificationSource: 'YOUTUBE_DATA_API',
        evidence: {
          reason: err instanceof Error ? err.message : 'YouTube verification failed',
        },
      };
    }
  }

  // INSTAGRAM
  const igAccount = accounts.find((a) => a.provider === 'instagram' && a.status === 'ACTIVE');
  if (!igAccount) {
    return {
      platform: 'INSTAGRAM',
      submittedUrl: parsed.normalizedUrl,
      extractedMediaId: parsed.extractedMediaId,
      status: 'MANUAL_REVIEW_REQUIRED',
      verificationSource: 'UNAVAILABLE',
      evidence: { reason: 'No active connected Instagram account found for creator.' },
    };
  }

  try {
    let accessToken = params.instagramAccessTokenOverride;
    if (!accessToken) {
      const cred = await getSocialCredentialByAccountId(igAccount.id);
      if (!cred) {
        return {
          platform: 'INSTAGRAM',
          submittedUrl: parsed.normalizedUrl,
          extractedMediaId: parsed.extractedMediaId,
          status: 'MANUAL_REVIEW_REQUIRED',
          verificationSource: 'UNAVAILABLE',
          evidence: { reason: 'Instagram credential unavailable; manual review required.' },
        };
      }
      accessToken = decryptToken(cred.token_ciphertext, cred.token_nonce);
    }

    const graphVersion = process.env.GRAPH_API_VERSION || 'v27.0';
    const mediaUrl = new URL(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(igAccount.provider_user_id)}/media`
    );
    mediaUrl.searchParams.set('fields', 'id,permalink,caption,timestamp,media_type');
    mediaUrl.searchParams.set('limit', '25');
    mediaUrl.searchParams.set('access_token', accessToken);

    const res = await fetchFn(mediaUrl.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      return {
        platform: 'INSTAGRAM',
        submittedUrl: parsed.normalizedUrl,
        extractedMediaId: parsed.extractedMediaId,
        status: 'MANUAL_REVIEW_REQUIRED',
        verificationSource: 'INSTAGRAM_GRAPH_API',
        evidence: { reason: `Instagram Graph API returned HTTP ${res.status}` },
      };
    }

    const data = (await res.json()) as {
      data?: Array<{
        id?: string;
        permalink?: string;
        caption?: string;
        timestamp?: string;
        media_type?: string;
      }>;
    };
    const shortcode = parsed.extractedMediaId;
    const match = (data.data || []).find(
      (m) => typeof m.permalink === 'string' && m.permalink.includes(`/${shortcode}`)
    );

    if (!match) {
      return {
        platform: 'INSTAGRAM',
        submittedUrl: parsed.normalizedUrl,
        extractedMediaId: shortcode,
        status: 'MANUAL_REVIEW_REQUIRED',
        verificationSource: 'INSTAGRAM_GRAPH_API',
        evidence: {
          reason: 'Matching permalink not found in recent connected Instagram media.',
          igUserId: igAccount.provider_user_id,
        },
      };
    }

    return {
      platform: 'INSTAGRAM',
      submittedUrl: parsed.normalizedUrl,
      extractedMediaId: shortcode,
      status: 'VERIFIED',
      verificationSource: 'INSTAGRAM_GRAPH_API',
      evidence: {
        mediaId: match.id,
        igUserId: igAccount.provider_user_id,
        username: igAccount.username,
        permalink: match.permalink,
        mediaType: match.media_type || null,
        publishedAt: match.timestamp || null,
      },
    };
  } catch (err) {
    return {
      platform: 'INSTAGRAM',
      submittedUrl: parsed.normalizedUrl,
      extractedMediaId: parsed.extractedMediaId,
      status: 'MANUAL_REVIEW_REQUIRED',
      verificationSource: 'INSTAGRAM_GRAPH_API',
      evidence: {
        reason: err instanceof Error ? err.message : 'Instagram verification failed',
      },
    };
  }
}
