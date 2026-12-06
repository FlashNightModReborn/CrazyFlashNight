/**
 * 武器求解器 — 逆问题：给定固定输入，求解 bulletPower 使 averageDPS 命中目标。
 *
 * 替代原版"人肉试错凑平衡"。averageDPS 随 power 单调增、balanceDPS 弱依赖 power，
 * 故 (averageDPS - 目标) 单调 → 二分稳解。覆盖最常见的"固定其余、解单发威力"场景。
 */
import { computeWeaponRow } from "./weapons.js";
import type { WeaponInput, WeaponOutput } from "./weapons.js";

export interface WeaponSolveResult {
  solvedPower: number;
  output: WeaponOutput;
  target: number;
  averageDPS: number;
  balanceDPS: number;
  converged: boolean;
}

export interface WeaponWeightedSolveResult {
  solveStatus:
    | "integer-feasible"
    | "no-positive-integer-in-band"
    | "invalid-input"
    | "invalid-output"
    | "scan-limit";
  reason?: string;
  upperBound?: number;
  feasibleIntervals?: Array<[number, number]>;
  bestPower?: number;
  bestResidual?: number;
  minimumChangePower?: number | null;
  integerSignCrossings?: number[];
  branchSignCrossings?: number[];
  multipleIntegerBands?: boolean;
  output?: WeaponOutput;
}

function computeConservativeWeightedUpperBound(
  fixed: Omit<WeaponInput, "bulletPower">,
  band: number,
): number {
  const {
    level: L,
    shootInterval: T,
    magSize: C,
    magPrice: E,
    weight: W,
    dualWieldFactor: D,
    pierceFactor: R,
    damageTypeFactor: H,
    shotgunValue: S,
    impact: I,
    extraWeightLayers: M,
  } = fixed;
  const den = T * (C - 1) + 900 * D;
  const imp = 0.9 + (0.2 * I) / (I + 50);
  const bb = ((L * 120 * imp * 1.6) / Math.pow(1.6, H - 1) + (W * 66) / H) / Math.pow(1.5, D - 1);
  const econ = (6000 * E) / (H * den * Math.pow(1.5, D - 1));
  const bn = bb + Math.max(econ, 16 * bb);
  const linear = L >= 35 ? 17 * L - 330 : 7 * L + 15;
  const x = Math.min(13, (L - 18) / 3.5) - 1;
  const bonus = L >= 25 ? linear * (1 + (x * x) / 100 + 0.05 * x) : linear;
  const z = (L >= 30 ? 120 : 30) / (S * Math.pow(3, R - 1));
  const boost =
    ((bn / Math.pow(1.5, 2 - D)) * L) / 128 +
    (1000 * (bonus + z) * (26.5 + L * 0.5)) / ((120 * 29 + 900 * D) * H);
  const upperWeighted = (bn + boost) * 1.45 * Math.pow(1.1, M);
  const mult = (R * C * (S + 1)) / 2;
  const slope = ((1000 * mult) / den) * ((D === 1 ? 1.5 : 1) + L / 128);
  const intercept = ((1000 * mult) / den) * ((D === 1 ? 30 : 20) + bonus + z);
  return Math.max(1, Math.ceil(((1 + band) * upperWeighted - intercept) / slope) + 1);
}

/**
 * 显式针对 weightedDPS 的正整数域有限穷举求解器（WBR-DPS-001/002，±5% 审核带）。
 * 处理周期伤害 5×、经济 DPS 与周期 DPS 2× 分段跳变，不默认单调或连续。
 */
export function solveWeaponPowerForWeightedDPS(
  fixed: Omit<WeaponInput, "bulletPower"> & { bulletPower?: number },
  opts?: { band?: number; maxScan?: number }
): WeaponWeightedSolveResult {
  const band = opts?.band ?? 0.05;
  const maxScan = opts?.maxScan ?? 2_000_000;
  if (!Number.isFinite(band) || band < 0 || !Number.isSafeInteger(maxScan) || maxScan < 1) {
    return { solveStatus: "invalid-input", reason: "invalid band or scan limit" };
  }

  const requiredPositive: Array<keyof Omit<WeaponInput, "bulletPower">> = [
    "level",
    "shootInterval",
    "magSize",
    "dualWieldFactor",
    "pierceFactor",
    "damageTypeFactor",
    "shotgunValue",
  ];
  const requiredNonNegative: Array<keyof Omit<WeaponInput, "bulletPower">> = [
    "magPrice",
    "weight",
    "impact",
  ];
  for (const key of requiredPositive) {
    const v = fixed[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      return { solveStatus: "invalid-input", reason: `invalid ${key}` };
    }
  }
  for (const key of requiredNonNegative) {
    const v = fixed[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
      return { solveStatus: "invalid-input", reason: `invalid ${key}` };
    }
  }
  if (
    !Number.isFinite(fixed.extraWeightLayers) ||
    (fixed.dualWieldFactor !== 1 && fixed.dualWieldFactor !== 2) ||
    fixed.level < 1 ||
    !Number.isInteger(fixed.magSize) ||
    fixed.magSize < 1
  ) {
    return { solveStatus: "invalid-input", reason: "domain violation" };
  }

  const upperBound = computeConservativeWeightedUpperBound(fixed, band);
  if (!Number.isFinite(upperBound) || upperBound < 1) {
    return { solveStatus: "invalid-input", reason: "invalid upper bound" };
  }
  if (upperBound > maxScan) {
    return { solveStatus: "scan-limit", upperBound };
  }

  const currentPower = fixed.bulletPower ?? 1;
  let bestPower = 1;
  let bestResidual = Number.POSITIVE_INFINITY;
  let bestAbs = Number.POSITIVE_INFINITY;
  let minimumChangePower: number | null = null;
  let minChangeDist = Number.POSITIVE_INFINITY;
  let minChangeAbs = Number.POSITIVE_INFINITY;

  const feasibleIntervals: Array<[number, number]> = [];
  const integerSignCrossings: number[] = [];
  const branchSignCrossings: number[] = [];
  let inInterval = false;
  let intervalStart = 1;
  let prevResidual: number | null = null;
  let prevBranch = 0;

  for (let p = 1; p <= upperBound; p++) {
    const out = computeWeaponRow({ ...fixed, bulletPower: p });
    if (!Number.isFinite(out.averageDPS) || !Number.isFinite(out.weightedDPS) || out.weightedDPS <= 0) {
      return { solveStatus: "invalid-output", upperBound };
    }
    const r = out.averageDPS / out.weightedDPS - 1;
    const absR = Math.abs(r);
    const branch =
      (out.cycleDamage > out.weightedCycleDamage * 5 ? 1 : 0) +
      (out.economicDPS > (out.balanceBaseDPS * fixed.level) / 3 ? 2 : 0) +
      (out.cycleDPS > out.balanceDPS * 2 ? 4 : 0);

    if (absR < bestAbs) {
      bestAbs = absR;
      bestPower = p;
      bestResidual = r;
    }

    if (absR <= band) {
      if (!inInterval) {
        inInterval = true;
        intervalStart = p;
      }
      const dist = Math.abs(p - currentPower);
      if (
        dist < minChangeDist ||
        (dist === minChangeDist && absR < minChangeAbs)
      ) {
        minChangeDist = dist;
        minChangeAbs = absR;
        minimumChangePower = p;
      }
    } else if (inInterval) {
      feasibleIntervals.push([intervalStart, p - 1]);
      inInterval = false;
    }

    if (prevResidual !== null && prevResidual * r < 0) {
      integerSignCrossings.push(p - 1);
      if (branch !== prevBranch) {
        branchSignCrossings.push(p - 1);
      }
    }
    prevResidual = r;
    prevBranch = branch;
  }
  if (inInterval) {
    feasibleIntervals.push([intervalStart, upperBound]);
  }

  return {
    solveStatus: feasibleIntervals.length > 0 ? "integer-feasible" : "no-positive-integer-in-band",
    upperBound,
    feasibleIntervals,
    bestPower,
    bestResidual,
    minimumChangePower,
    integerSignCrossings,
    branchSignCrossings,
    multipleIntegerBands: feasibleIntervals.length > 1,
    output: computeWeaponRow({ ...fixed, bulletPower: bestPower }),
  };
}

/**
 * @param fixed   除 bulletPower 外的全部输入（bulletPower 给了也会被覆盖）。
 * @param target  目标 averageDPS；省略时取 balanceDPS（自洽平衡，每轮重算）。
 */
export function solveWeaponPower(
  fixed: Omit<WeaponInput, "bulletPower"> & { bulletPower?: number },
  target?: number,
  opts?: { lo?: number; hi?: number; iterations?: number }
): WeaponSolveResult {
  let lo = opts?.lo ?? 0;
  let hi = opts?.hi ?? 1e7;
  const iters = opts?.iterations ?? 64;

  for (let i = 0; i < iters; i++) {
    const mid = (lo + hi) / 2;
    const r = computeWeaponRow({ ...fixed, bulletPower: mid });
    const tgt = target ?? r.balanceDPS;
    if (r.averageDPS > tgt) hi = mid;
    else lo = mid;
  }

  const solvedPower = (lo + hi) / 2;
  const output = computeWeaponRow({ ...fixed, bulletPower: solvedPower });
  const finalTarget = target ?? output.balanceDPS;
  const converged =
    Math.abs(output.averageDPS - finalTarget) / (Math.abs(finalTarget) + 1e-9) < 0.01;

  return {
    solvedPower,
    output,
    target: finalTarget,
    averageDPS: output.averageDPS,
    balanceDPS: output.balanceDPS,
    converged,
  };
}
