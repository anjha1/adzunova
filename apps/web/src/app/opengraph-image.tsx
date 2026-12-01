import { ImageResponse } from 'next/og';

export const alt = 'Adzunova — Creator & Brand Collaboration Marketplace';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px',
          background: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 60%, #312e81 100%)',
          color: '#ffffff',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: '#4f46e5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '24px',
              fontWeight: 900,
            }}
          >
            A
          </div>
          <span style={{ fontSize: '28px', fontWeight: 800, letterSpacing: '-0.02em' }}>
            Adzunova
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '920px' }}>
          <div style={{ fontSize: '56px', fontWeight: 900, lineHeight: 1.08, letterSpacing: '-0.03em' }}>
            Creator &amp; Brand Collaboration Infrastructure
          </div>
          <div style={{ fontSize: '26px', color: '#cbd5e1', lineHeight: 1.4 }}>
            API-verified audience data, structured campaign briefs, and transparent deal workflows.
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '20px', color: '#a5b4fc' }}>
          <span>adzunova.tech</span>
          <span>en-IN</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
