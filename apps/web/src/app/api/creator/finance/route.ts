import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { getCreatorFinanceData, type FinanceQueryFilters } from '@adzunova/payments-db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const sp = req.nextUrl.searchParams;
    const modeParam = (sp.get('mode') || 'TEST').toUpperCase();
    const mode: FinanceQueryFilters['mode'] =
      modeParam === 'LIVE' || modeParam === 'ALL' ? modeParam : 'TEST';

    const data = await getCreatorFinanceData(session.user.id, {
      mode,
      status: sp.get('status') || undefined,
      search: sp.get('search') || undefined,
      fromDate: sp.get('fromDate') || undefined,
      toDate: sp.get('toDate') || undefined,
      page: sp.get('page') ? Number(sp.get('page')) : 1,
      pageSize: sp.get('pageSize') ? Number(sp.get('pageSize')) : 20,
    });

    return NextResponse.json(data);
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
