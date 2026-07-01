import { describe, it, expect } from 'vitest';
import { parse } from './index';
import { FIXTURES, FIXTURE_FIELDS, actualValue, type FixtureField } from './fixtures';

interface Stat {
  tp: number; // predicted non-null and correct
  fp: number; // predicted non-null but wrong (or should have been null)
  fn: number; // expected non-null but predicted null or wrong
  expectedPresent: number;
  predictedPresent: number;
}

function eq(a: unknown, b: unknown): boolean {
  return a === b;
}

describe('parser precision/recall across fixtures', () => {
  it('reports per-field precision and recall', () => {
    const stats: Record<FixtureField, Stat> = {} as Record<FixtureField, Stat>;
    for (const f of FIXTURE_FIELDS) {
      stats[f] = { tp: 0, fp: 0, fn: 0, expectedPresent: 0, predictedPresent: 0 };
    }

    const mismatches: string[] = [];

    for (const fx of FIXTURES) {
      const parsed = parse(fx.text);
      for (const field of FIXTURE_FIELDS) {
        const exp = fx.expected[field];
        const act = actualValue(parsed, field);
        const s = stats[field];
        if (exp !== null) s.expectedPresent++;
        if (act !== null) s.predictedPresent++;

        if (exp !== null && act !== null && eq(exp, act)) {
          s.tp++;
        } else if (act !== null && !eq(exp, act)) {
          s.fp++;
          if (exp !== null) s.fn++;
          mismatches.push(`[${field}] "${fx.name}" expected=${JSON.stringify(exp)} got=${JSON.stringify(act)}`);
        } else if (exp !== null && act === null) {
          s.fn++;
          mismatches.push(`[${field}] "${fx.name}" expected=${JSON.stringify(exp)} got=null`);
        }
      }
    }

    const rows: string[] = [];
    let microTp = 0;
    let microFp = 0;
    let microFn = 0;
    for (const field of FIXTURE_FIELDS) {
      const s = stats[field];
      const precision = s.tp + s.fp > 0 ? s.tp / (s.tp + s.fp) : 1;
      const recall = s.tp + s.fn > 0 ? s.tp / (s.tp + s.fn) : 1;
      const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
      microTp += s.tp;
      microFp += s.fp;
      microFn += s.fn;
      rows.push(
        `${field.padEnd(14)} P=${precision.toFixed(2)} R=${recall.toFixed(2)} F1=${f1.toFixed(2)}  (tp=${s.tp} fp=${s.fp} fn=${s.fn})`,
      );
    }
    const microP = microTp + microFp > 0 ? microTp / (microTp + microFp) : 1;
    const microR = microTp + microFn > 0 ? microTp / (microTp + microFn) : 1;
    const microF1 = microP + microR > 0 ? (2 * microP * microR) / (microP + microR) : 0;

    console.log('\n===== Parser precision/recall (value match, confidence ignored) =====');
    console.log(`fixtures: ${FIXTURES.length}`);
    for (const r of rows) console.log('  ' + r);
    console.log(`  ${'OVERALL'.padEnd(14)} P=${microP.toFixed(2)} R=${microR.toFixed(2)} F1=${microF1.toFixed(2)}`);
    if (mismatches.length) {
      console.log('\n  mismatches:');
      for (const m of mismatches) console.log('   - ' + m);
    }
    console.log('=====================================================================\n');

    expect(FIXTURES.length).toBeGreaterThanOrEqual(30);
  });
});
