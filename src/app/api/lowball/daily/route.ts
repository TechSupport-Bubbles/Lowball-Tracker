import { NextRequest, NextResponse } from 'next/server';

const LOWBALL_API_URL = 'https://lowball.clubpark.app/api/v1/tracker/daily';
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const key = process.env.LOWBALL_TRACKER_KEY;
  if (!key) {
    return NextResponse.json(
      { error: 'Missing LOWBALL_TRACKER_KEY on the server.' },
      { status: 500 }
    );
  }

  const day = request.nextUrl.searchParams.get('day')?.trim() ?? '';
  if (!DATE_REGEX.test(day) || day < '2026-11-20') {
    return NextResponse.json(
      { error: 'Invalid day parameter. Use YYYY-MM-DD from 2026-11-20 onward.' },
      { status: 400 }
    );
  }

  const url = new URL(LOWBALL_API_URL);
  url.searchParams.set('day', day);

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store',
      redirect: 'error',
    });

    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After') ?? '60';
      return NextResponse.json(
        { error: `Rate limited by Lowball API. Retry in ${retryAfter}s.`, retryAfter },
        { status: 429, headers: { 'Retry-After': retryAfter } }
      );
    }

    if (response.status === 401) {
      return NextResponse.json(
        { error: 'Unauthorized (401). Check or renew LOWBALL_TRACKER_KEY with Stefan.' },
        { status: 401 }
      );
    }

    if (!response.ok) {
      return NextResponse.json(
        { error: `Lowball API returned HTTP ${response.status}.` },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to reach Lowball API.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}