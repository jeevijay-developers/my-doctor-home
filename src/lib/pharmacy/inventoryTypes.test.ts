import { describe, it, expect } from 'vitest';
import { isStockMovementType } from './inventoryTypes';

describe('isStockMovementType', () => {
  it('accepts every valid movement type', () => {
    const valid = ['grn_receipt', 'sale', 'return_in', 'return_out', 'adjustment', 'expiry_writeoff'];
    for (const v of valid) {
      expect(isStockMovementType(v)).toBe(true);
    }
  });

  it('rejects an unrecognized string', () => {
    expect(isStockMovementType('not_a_real_type')).toBe(false);
  });
});
