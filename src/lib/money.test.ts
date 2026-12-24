// ============================================================
// money.test.ts — Tests for centavo math & signed PHP formatting
// ============================================================

import {
  toCentavos,
  fromCentavos,
  addMoney,
  subtractMoney,
  formatSignedPhp,
} from './money';

describe('toCentavos', () => {
  it('converts pesos to integer centavos', () => {
    expect(toCentavos(0)).toBe(0);
    expect(toCentavos(12.34)).toBe(1234);
    expect(toCentavos(-12.34)).toBe(-1234);
    expect(toCentavos(1000.05)).toBe(100005);
  });

  it('rounds sub-centavo values and normalizes -0 to 0', () => {
    expect(toCentavos(1.006)).toBe(101);
    expect(toCentavos(1.004)).toBe(100);
    expect(Object.is(toCentavos(-0), 0)).toBe(true);
    expect(Object.is(toCentavos(-0.001), 0)).toBe(true);
  });

  it('guards non-finite numbers by returning 0', () => {
    expect(toCentavos(NaN)).toBe(0);
    expect(toCentavos(Infinity)).toBe(0);
    expect(toCentavos(-Infinity)).toBe(0);
  });
});

describe('fromCentavos', () => {
  it('converts integer centavos back to pesos', () => {
    expect(fromCentavos(0)).toBe(0);
    expect(fromCentavos(1234)).toBe(12.34);
    expect(fromCentavos(-1234)).toBe(-12.34);
  });

  it('normalizes -0 and non-finite inputs to 0', () => {
    expect(Object.is(fromCentavos(-0), 0)).toBe(true);
    expect(fromCentavos(NaN)).toBe(0);
    expect(fromCentavos(Infinity)).toBe(0);
  });
});

describe('addMoney & subtractMoney', () => {
  it('eliminates IEEE-754 float drift', () => {
    expect(addMoney(0.1, 0.2)).toBe(0.3);
    expect(subtractMoney(0.3, 0.1)).toBe(0.2);
    expect(addMoney(19.99, 0.01)).toBe(20);
    expect(subtractMoney(100.1, 100.09)).toBe(0.01);
  });

  it('handles negative values and preserves exact signs', () => {
    expect(subtractMoney(50, 75.25)).toBe(-25.25);
    expect(addMoney(-10.5, -2.25)).toBe(-12.75);
    expect(Object.is(subtractMoney(10.5, 10.5), 0)).toBe(true);
  });
});

describe('formatSignedPhp', () => {
  it('formats positive numbers with and without showPlus', () => {
    expect(formatSignedPhp(1234.56)).toBe('₱1,234.56');
    expect(formatSignedPhp(1234.56, { showPlus: true })).toBe('+₱1,234.56');
    expect(formatSignedPhp(0.5)).toBe('₱0.50');
    expect(formatSignedPhp(1000000)).toBe('₱1,000,000.00');
  });

  it('preserves negative signs without ever stripping minus', () => {
    expect(formatSignedPhp(-1234.56)).toBe('-₱1,234.56');
    expect(formatSignedPhp(-1234.56, { showPlus: true })).toBe('-₱1,234.56');
    expect(formatSignedPhp(-0.01)).toBe('-₱0.01');
  });

  it('formats zero, -0, tiny near-zero, and non-finite inputs as ₱0.00', () => {
    expect(formatSignedPhp(0)).toBe('₱0.00');
    expect(formatSignedPhp(-0)).toBe('₱0.00');
    expect(formatSignedPhp(0, { showPlus: true })).toBe('₱0.00');
    expect(formatSignedPhp(-0.001)).toBe('₱0.00');
    expect(formatSignedPhp(NaN)).toBe('₱0.00');
    expect(formatSignedPhp(Infinity)).toBe('₱0.00');
  });

  it('masks output when hideAmounts is true', () => {
    expect(formatSignedPhp(1234.56, { hideAmounts: true })).toBe('****');
    expect(formatSignedPhp(-1234.56, { hideAmounts: true })).toBe('****');
    expect(formatSignedPhp(0, { hideAmounts: true, showPlus: true })).toBe('****');
  });
});
