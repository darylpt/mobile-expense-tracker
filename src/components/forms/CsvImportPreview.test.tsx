import { maskCsvErrorMessage } from './CsvImportPreview';

describe('maskCsvErrorMessage', () => {
  test('masks numeric and currency tokens when hideAmounts is on', () => {
    expect(maskCsvErrorMessage('Invalid amount: "₱1489.00"', true)).not.toContain('₱');
    expect(maskCsvErrorMessage('Invalid amount: "₱1489.00"', true)).toContain('****');
    expect(maskCsvErrorMessage('Expected 7 columns, got 3: "a,₱1,489.00,b"', true)).not.toContain('1,489');
    expect(maskCsvErrorMessage('Invalid amount: "₱1489.00"', false)).toContain('₱1489.00');
  });
});
