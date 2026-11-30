/**
 * Deterministic seeded PRNG (Mulberry32) and exact Poisson sampler.
 * Splitting lambda into chunks <= 25 uses Knuth's algorithm without exp(-lambda) underflow,
 * preserving exact Poisson distribution by additivity of independent Poisson variables.
 */
export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  /** Uniform float in [0, 1) */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform integer in [0, maxExclusive) */
  nextInt(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  /** Exact Poisson(lambda) sample */
  poisson(lambda: number): number {
    if (lambda <= 0) return 0;
    let total = 0;
    let rem = lambda;
    while (rem > 0) {
      const step = rem > 25 ? 25 : rem;
      rem -= step;
      const L = Math.exp(-step);
      let k = 0;
      let p = 1.0;
      do {
        k++;
        const u = this.next();
        p *= u === 0 ? 1e-16 : u;
      } while (p > L);
      total += k - 1;
    }
    return total;
  }
}

/**
 * Computes Poisson PMF array P(X = d) for d = 0..cap safely for any lambda >= 0.
 */
export function poissonPMF(lambda: number, cap: number, out?: Float64Array): Float64Array {
  const res = out && out.length === cap + 1 ? out : new Float64Array(cap + 1);
  if (lambda <= 0) {
    res.fill(0);
    res[0] = 1.0;
    return res;
  }

  if (lambda < 500) {
    let p = Math.exp(-lambda);
    res[0] = p;
    for (let d = 1; d <= cap; d++) {
      p = (p * lambda) / d;
      res[d] = p;
    }
    return res;
  }

  // Log-space fallback for extreme lambda to avoid exp(-lambda) underflow
  const logLam = Math.log(lambda);
  let logFact = 0;
  for (let d = 0; d <= cap; d++) {
    if (d > 1) logFact += Math.log(d);
    res[d] = Math.exp(-lambda + d * logLam - logFact);
  }
  return res;
}
