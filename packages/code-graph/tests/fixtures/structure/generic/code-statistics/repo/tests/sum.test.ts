import { sum } from '../src/sum';

// 더하기
test('sum', () => {
  expect(sum(1, 2)).toBe(3);
});
