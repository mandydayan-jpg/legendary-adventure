export type UpstreamProblem = 'unreachable' | 'timeout' | 'too_large' | 'wrong_type' | 'refused' | 'bad_answer';

/** Carries a code and nothing else, so a query or a key can never end up in a log. */
export class UpstreamError extends Error {
  readonly problem: UpstreamProblem;

  constructor(problem: UpstreamProblem) {
    super(problem);
    this.name = 'UpstreamError';
    this.problem = problem;
  }
}

export interface UpstreamRequest {
  /** Built by us from the configured host. Input from a visitor is only ever a query value or a number in it. */
  readonly url: URL;
  /** Identifies this application to the service. */
  readonly agent: string;
  /** Media types to accept, such as `application/json`. */
  readonly types: readonly string[];
  readonly maxBytes: number;
  readonly timeoutMs: number;
}

export interface UpstreamAnswer {
  readonly status: number;
  readonly type: string;
  readonly body: Buffer;
}

async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new UpstreamError('too_large');
  const chunks: Uint8Array[] = [];
  let size = 0;
  // The declared length may be missing or wrong, so the bytes are counted as they arrive.
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new UpstreamError('too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * One GET request to a configured service. A redirect is an error: following it
 * would let the service choose which host our server talks to.
 */
export async function requestUpstream({ url, agent, types, maxBytes, timeoutMs }: UpstreamRequest): Promise<UpstreamAnswer> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, {
      signal,
      redirect: 'error',
      headers: { 'user-agent': agent, accept: types.join(', ') },
    });
    const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (response.ok && !types.includes(type)) {
      await response.body?.cancel();
      throw new UpstreamError('wrong_type');
    }
    return { status: response.status, type, body: await readLimited(response, maxBytes) };
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    throw new UpstreamError(signal.aborted ? 'timeout' : 'unreachable');
  }
}
