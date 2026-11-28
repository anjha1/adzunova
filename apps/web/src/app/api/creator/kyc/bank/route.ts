import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { addOrReplaceCreatorBankAccount } from '@adzunova/payments-db';
import { getBankValidationPort } from '@/lib/payments/kyc-payout-ports';
import { loadPaymentsEnv } from '@/lib/payments/env';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      accountHolderName?: unknown;
      ifsc?: unknown;
      accountNumber?: unknown;
    };
    const accountHolderName = String(body.accountHolderName ?? '').trim();
    const ifsc = String(body.ifsc ?? '').trim().toUpperCase();
    const accountNumber = String(body.accountNumber ?? '').replace(/\s+/g, '');

    const env = loadPaymentsEnv();
    const port = getBankValidationPort();
    const validation = await port.validateBankAccount({
      creatorId: session.user.id,
      accountHolderName,
      ifsc,
      accountNumber,
    });

    const saved = await addOrReplaceCreatorBankAccount({
      creatorId: session.user.id,
      accountHolderName,
      ifsc,
      accountNumber,
      validationStatus: validation.status,
      validationProvider: validation.provider,
      validationProviderRef: validation.providerRef,
      coolingOffHours: env.bankCoolingOffHours,
    });

    return NextResponse.json({ bankAccount: saved }, { status: 201 });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
