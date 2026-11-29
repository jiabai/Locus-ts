const decimalDigit = /\p{Decimal_Number}/u;

function asciiDigit(digit: string): string {
  // Unicode 把每组十进制数字按 0 至 9 连续排列，相邻的数字组也遵循此顺序。
  const code = digit.codePointAt(0)!;
  let start = code;
  while (decimalDigit.test(String.fromCodePoint(start - 1))) start--;
  return String((code - start) % 10);
}

/** 与 Python int(text) 使用相同的十进制语法，调用方再检查分集或媒体字段的范围。 */
export function pythonIntegerString(value: string): number | null {
  const text = value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
  if (!/^[+-]?\p{Decimal_Number}(?:_?\p{Decimal_Number})*$/u.test(text)) return null;
  const digits = text.replaceAll('_', '').replace(/(?![0-9])\p{Decimal_Number}/gu, asciiDigit);
  if (digits.replace(/^[+-]/u, '').length > 4300) return null;
  return Number(digits);
}
