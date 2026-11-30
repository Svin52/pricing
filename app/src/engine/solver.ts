import { DPSolution, ScenarioData } from './types';
import { poissonPMF } from './rng';

interface SparsePMFRow {
  dMin: number;
  dMax: number;
  probs: Float64Array; // full pmf up to cap
  tailCum: Float64Array; // tailCum[c] = P(D >= c) for c = 0..cap
  expSales: Float64Array; // expSales[c] = E[min(D, c)] for c = 0..cap
}

function buildSparseRow(lambda: number, cap: number): SparsePMFRow {
  const probs = poissonPMF(lambda, cap);
  const tailCum = new Float64Array(cap + 1);
  const expSales = new Float64Array(cap + 1);

  let cdfPrev = 0.0;
  let dMin = cap;
  let dMax = 0;

  for (let c = 0; c <= cap; c++) {
    tailCum[c] = Math.max(0.0, Math.min(1.0, 1.0 - cdfPrev));
    if (probs[c] > 1e-11) {
      if (c < dMin) dMin = c;
      if (c > dMax) dMax = c;
    }
    cdfPrev += probs[c];
  }

  // E[min(D, c)] = sum_{s=1..c} P(D >= s)
  let acc = 0.0;
  expSales[0] = 0.0;
  for (let c = 1; c <= cap; c++) {
    acc += tailCum[c];
    expSales[c] = acc;
  }

  if (dMin > dMax) {
    dMin = 0;
    dMax = 0;
  }

  return { dMin, dMax, probs, tailCum, expSales };
}

/**
 * Exact backward-induction Nash equilibrium solver mirroring pricing/solver.py::solve.
 * Uses a fast O(1)-transition path for exact demand and a sparse-banded factored
 * (MA @ F) @ MB^T path for Poisson demand.
 */
export function solveDP(
  sc: ScenarioData,
  scenarioHash: string,
  tol = 1e-9,
  onProgress?: (done: number, total: number) => void
): DPSolution {
  const t0 = performance.now();
  const K = sc.nLevels;
  const N = sc.nPeriods;
  const cA = sc.capacityA;
  const cB = sc.capacityB;
  const nA = cA + 1;
  const nB = cB + 1;
  const strideCB = K;
  const strideCA = nB * K;
  const sliceSize = nA * nB * K;

  const eps = tol * sc.prices[K - 1] * Math.max(cA + cB, 1);

  // Store only current and next period values to minimize memory footprint
  let nxtA = new Float64Array(sliceSize);
  let nxtB = new Float64Array(sliceSize);
  let curA = new Float64Array(sliceSize);
  let curB = new Float64Array(sliceSize);

  const policy = new Int16Array((N + 1) * sliceSize);
  policy.fill(-1);

  if (sc.mode === 'exact') {
    for (let k = N - 1; k >= 0; k--) {
      const baseKK = k * K * K;
      const baseK = k * K;

      if (k === 0) {
        for (let j = 0; j < K; j++) {
          const pA = sc.prices[j];
          const pB = sc.prices[j];
          const dA = sc.demandA[baseKK + j * K + j];
          const dB = sc.demandB[baseKK + j * K + j];
          const mA = sc.monoA[baseK + j];
          const mB = sc.monoB[baseK + j];

          for (let ca = 0; ca <= cA; ca++) {
            const caRow = ca * strideCA;
            for (let cb = 0; cb <= cB; cb++) {
              const sa = ca < (cb > 0 ? dA : mA) ? ca : (cb > 0 ? dA : mA);
              const sb = cb < (ca > 0 ? dB : mB) ? cb : (ca > 0 ? dB : mB);
              const nextIdx = (ca - sa) * strideCA + (cb - sb) * strideCB + j;
              const outIdx = caRow + cb * strideCB + j;
              curA[outIdx] = pA * sa + nxtA[nextIdx];
              curB[outIdx] = pB * sb + nxtB[nextIdx];
            }
          }
        }
        onProgress?.(N, N);
        break;
      }

      const moverA = k % 2 === 1;
      const polBase = k * sliceSize;

      // Initialize with i = 0, then iterate i = 1..K-1 matching solver.py tie-breaking
      for (let j = 0; j < K; j++) {
        for (let ca = 0; ca <= cA; ca++) {
          const caRow = ca * strideCA;
          for (let cb = 0; cb <= cB; cb++) {
            let bestOwn = -Infinity;
            let bestA = 0.0;
            let bestB = 0.0;
            let bestI = 0;

            for (let i = 0; i < K; i++) {
              const ia = moverA ? i : j;
              const ib = moverA ? j : i;
              const dA = cb > 0 ? sc.demandA[baseKK + ia * K + ib] : sc.monoA[baseK + ia];
              const dB = ca > 0 ? sc.demandB[baseKK + ia * K + ib] : sc.monoB[baseK + ib];
              const sa = ca < dA ? ca : dA;
              const sb = cb < dB ? cb : dB;
              const nextIdx = (ca - sa) * strideCA + (cb - sb) * strideCB + i;
              const qa = sc.prices[ia] * sa + nxtA[nextIdx];
              const qb = sc.prices[ib] * sb + nxtB[nextIdx];
              const own = moverA ? qa : qb;

              if (i === 0 || own > bestOwn + eps) {
                bestOwn = own;
                bestA = qa;
                bestB = qb;
                bestI = i;
              }
            }

            const outIdx = caRow + cb * strideCB + j;
            curA[outIdx] = bestA;
            curB[outIdx] = bestB;
            if ((moverA && ca === 0) || (!moverA && cb === 0)) {
              policy[polBase + outIdx] = -1;
            } else {
              policy[polBase + outIdx] = bestI;
            }
          }
        }
      }

      const tmpA = nxtA;
      nxtA = curA;
      curA = tmpA;
      const tmpB = nxtB;
      nxtB = curB;
      curB = tmpB;

      onProgress?.(N - k, N);
    }

    const startIdx = cA * strideCA + cB * strideCB + sc.startPriceIndex;
    return {
      nPeriods: N,
      capacityA: cA,
      capacityB: cB,
      nLevels: K,
      policy,
      expectedRevA: curA[startIdx],
      expectedRevB: curB[startIdx],
      seconds: (performance.now() - t0) / 1000,
      scenarioHash,
    };
  }

  // ---- POISSON MODE ----
  // Scratch buffers for factored expectation (MA @ F) @ MB^T
  const fA = new Float64Array(nA * nB);
  const fB = new Float64Array(nA * nB);
  const tmpMA_A = new Float64Array(nA * nB);
  const tmpMA_B = new Float64Array(nA * nB);
  const qA = new Float64Array(nA * nB);
  const qB = new Float64Array(nA * nB);

  const bestOwnArr = new Float64Array(nA * nB * K);
  const bestAArr = new Float64Array(nA * nB * K);
  const bestBArr = new Float64Array(nA * nB * K);
  const bestIArr = new Int16Array(nA * nB * K);

  function computeQPair(
    rowA: SparsePMFRow,
    rowB: SparsePMFRow,
    rowAm: SparsePMFRow,
    rowBm: SparsePMFRow,
    priceA: number,
    priceB: number,
    nextLevel: number
  ) {
    // Extract contiguous F slices for nextLevel
    for (let ca = 0; ca <= cA; ca++) {
      const srcRow = ca * strideCA;
      const dstRow = ca * nB;
      for (let cb = 0; cb <= cB; cb++) {
        const idx = srcRow + cb * strideCB + nextLevel;
        fA[dstRow + cb] = nxtA[idx];
        fB[dstRow + cb] = nxtB[idx];
      }
    }

    // Step 1: tmpMA[ca, cb'] = sum_{ca'} MA[ca, ca'] * F[ca', cb']
    // Only needed for ca >= 1 and cb' >= 0 (actually cb >= 1 uses cb' >= 0)
    const pA = rowA.probs;
    const tA = rowA.tailCum;
    const dMinA = rowA.dMin;
    const dMaxA = rowA.dMax;

    for (let ca = 1; ca <= cA; ca++) {
      const dstRow = ca * nB;
      const tailA = tA[ca];
      const maxS = Math.min(dMaxA, ca - 1);
      const minS = dMinA;

      for (let cb = 0; cb <= cB; cb++) {
        let sAVal = tailA * fA[cb]; // ca' = 0
        let sBVal = tailA * fB[cb];
        for (let s = minS; s <= maxS; s++) {
          const prob = pA[s];
          const srcIdx = (ca - s) * nB + cb;
          sAVal += prob * fA[srcIdx];
          sBVal += prob * fB[srcIdx];
        }
        tmpMA_A[dstRow + cb] = sAVal;
        tmpMA_B[dstRow + cb] = sBVal;
      }
    }

    // Step 2: E[ca, cb] = sum_{cb'} tmpMA[ca, cb'] * MB[cb, cb'] for ca >= 1, cb >= 1
    const pB = rowB.probs;
    const tB = rowB.tailCum;
    const dMinB = rowB.dMin;
    const dMaxB = rowB.dMax;
    const expA = rowA.expSales;
    const expB = rowB.expSales;

    for (let ca = 1; ca <= cA; ca++) {
      const rowOffset = ca * nB;
      const revA = priceA * expA[ca];
      const t0A = tmpMA_A[rowOffset]; // cb' = 0
      const t0B = tmpMA_B[rowOffset];

      for (let cb = 1; cb <= cB; cb++) {
        const tailB = tB[cb];
        const maxS = Math.min(dMaxB, cb - 1);
        const minS = dMinB;
        let eA = tailB * t0A;
        let eB = tailB * t0B;
        for (let s = minS; s <= maxS; s++) {
          const prob = pB[s];
          const srcIdx = rowOffset + (cb - s);
          eA += prob * tmpMA_A[srcIdx];
          eB += prob * tmpMA_B[srcIdx];
        }
        qA[rowOffset + cb] = revA + eA;
        qB[rowOffset + cb] = priceB * expB[cb] + eB;
      }
    }

    // Boundary 1: cb == 0 (B sold out -> A is monopolist)
    const pAm = rowAm.probs;
    const tAm = rowAm.tailCum;
    const dMinAm = rowAm.dMin;
    const dMaxAm = rowAm.dMax;
    const expAm = rowAm.expSales;

    for (let ca = 1; ca <= cA; ca++) {
      const tail = tAm[ca];
      const maxS = Math.min(dMaxAm, ca - 1);
      let eA = tail * fA[0];
      let eB = tail * fB[0];
      for (let s = dMinAm; s <= maxS; s++) {
        const prob = pAm[s];
        const srcIdx = (ca - s) * nB;
        eA += prob * fA[srcIdx];
        eB += prob * fB[srcIdx];
      }
      qA[ca * nB] = priceA * expAm[ca] + eA;
      qB[ca * nB] = eB;
    }

    // Boundary 2: ca == 0 (A sold out -> B is monopolist)
    const pBm = rowBm.probs;
    const tBm = rowBm.tailCum;
    const dMinBm = rowBm.dMin;
    const dMaxBm = rowBm.dMax;
    const expBm = rowBm.expSales;

    for (let cb = 1; cb <= cB; cb++) {
      const tail = tBm[cb];
      const maxS = Math.min(dMaxBm, cb - 1);
      let eA = tail * fA[0];
      let eB = tail * fB[0];
      for (let s = dMinBm; s <= maxS; s++) {
        const prob = pBm[s];
        eA += prob * fA[cb - s];
        eB += prob * fB[cb - s];
      }
      qA[cb] = eA;
      qB[cb] = priceB * expBm[cb] + eB;
    }

    // Corner: ca == 0 && cb == 0
    qA[0] = fA[0];
    qB[0] = fB[0];
  }

  for (let k = N - 1; k >= 0; k--) {
    const baseKK = k * K * K;
    const baseK = k * K;

    // Precompute sparse Poisson PMF rows for period k
    const pmfAm: SparsePMFRow[] = new Array(K);
    const pmfBm: SparsePMFRow[] = new Array(K);
    for (let i = 0; i < K; i++) {
      pmfAm[i] = buildSparseRow(sc.monoA[baseK + i], cA);
      pmfBm[i] = buildSparseRow(sc.monoB[baseK + i], cB);
    }

    if (k === 0) {
      for (let j = 0; j < K; j++) {
        const rowA = buildSparseRow(sc.demandA[baseKK + j * K + j], cA);
        const rowB = buildSparseRow(sc.demandB[baseKK + j * K + j], cB);
        computeQPair(rowA, rowB, pmfAm[j], pmfBm[j], sc.prices[j], sc.prices[j], j);
        for (let ca = 0; ca <= cA; ca++) {
          const srcRow = ca * nB;
          const dstRow = ca * strideCA;
          for (let cb = 0; cb <= cB; cb++) {
            const outIdx = dstRow + cb * strideCB + j;
            curA[outIdx] = qA[srcRow + cb];
            curB[outIdx] = qB[srcRow + cb];
          }
        }
      }
      onProgress?.(N, N);
      break;
    }

    const moverA = k % 2 === 1;
    const polBase = k * sliceSize;

    for (let i = 0; i < K; i++) {
      for (let j = 0; j < K; j++) {
        const ia = moverA ? i : j;
        const ib = moverA ? j : i;
        const rowA = buildSparseRow(sc.demandA[baseKK + ia * K + ib], cA);
        const rowB = buildSparseRow(sc.demandB[baseKK + ia * K + ib], cB);
        computeQPair(rowA, rowB, pmfAm[ia], pmfBm[ib], sc.prices[ia], sc.prices[ib], i);

        const jBase = j * nA * nB;
        if (i === 0) {
          for (let idx = 0; idx < nA * nB; idx++) {
            const qaVal = qA[idx];
            const qbVal = qB[idx];
            bestOwnArr[jBase + idx] = moverA ? qaVal : qbVal;
            bestAArr[jBase + idx] = qaVal;
            bestBArr[jBase + idx] = qbVal;
            bestIArr[jBase + idx] = 0;
          }
        } else {
          for (let idx = 0; idx < nA * nB; idx++) {
            const qaVal = qA[idx];
            const qbVal = qB[idx];
            const own = moverA ? qaVal : qbVal;
            const slot = jBase + idx;
            if (own > bestOwnArr[slot] + eps) {
              bestOwnArr[slot] = own;
              bestAArr[slot] = qaVal;
              bestBArr[slot] = qbVal;
              bestIArr[slot] = i;
            }
          }
        }
      }
    }

    // Write (j, ca, cb) into (ca, cb, j)
    for (let j = 0; j < K; j++) {
      const jBase = j * nA * nB;
      for (let ca = 0; ca <= cA; ca++) {
        const srcRow = jBase + ca * nB;
        const dstRow = ca * strideCA;
        for (let cb = 0; cb <= cB; cb++) {
          const outIdx = dstRow + cb * strideCB + j;
          curA[outIdx] = bestAArr[srcRow + cb];
          curB[outIdx] = bestBArr[srcRow + cb];
          if ((moverA && ca === 0) || (!moverA && cb === 0)) {
            policy[polBase + outIdx] = -1;
          } else {
            policy[polBase + outIdx] = bestIArr[srcRow + cb];
          }
        }
      }
    }

    const tmpA = nxtA;
    nxtA = curA;
    curA = tmpA;
    const tmpB = nxtB;
    nxtB = curB;
    curB = tmpB;

    onProgress?.(N - k, N);
  }

  const startIdx = cA * strideCA + cB * strideCB + sc.startPriceIndex;
  return {
    nPeriods: N,
    capacityA: cA,
    capacityB: cB,
    nLevels: K,
    policy,
    expectedRevA: curA[startIdx],
    expectedRevB: curB[startIdx],
    seconds: (performance.now() - t0) / 1000,
    scenarioHash,
  };
}
