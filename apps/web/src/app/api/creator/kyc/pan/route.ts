import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { upsertCreatorPanKyc } from '@adzunova/payments-db';
import { getKycPort } from '@/lib/payments/kyc-payout-ports';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as { pan?: unknown; idProofAssetId?: unknown };
    const pan = String(body.pan ?? '').trim().toUpperCase();
    const idProofAssetId = body.idProofAssetId ? String(body.idProofAssetId).trim() : null;

    const port = getKycPort();
    const verification = await port.verifyPan({ pan, creatorId: session.user.id });

    const saved = await upsertCreatorPanKyc({
      creatorId: session.user.id,
      pan,
      idProofAssetId,
      panStatus: verification.status,
      provider: verification.provider,
      providerRef: verification.providerRef,
    });

    return NextResponse.json({ kyc: saved });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
