/** Exact decimal numbers, because 0.1 + 0.2 is not 0.3 in a JavaScript number. The value is digits / 10^places. */
export interface Decimal {
  digits: bigint;
  places: number;
}

const NUMBER = /^[+-]?(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:e([+-]?[0-9]+))?$/i;
const NOT_FINITE = /^[+-]?(?:inf(?:inity)?|s?nan[0-9]*)$/i;
const MOST_DIGITS = 28;

export type Reading = Decimal | "not a number" | "not greater than 0" | "too many digits";

/** Reads text like Python's Decimal does, because the command line uses that. */
export function readPositive(text: string): Reading {
  const cleaned = text.trim().replaceAll("_", "");
  if (NOT_FINITE.test(cleaned)) return "not greater than 0";
  const parts = NUMBER.exec(cleaned);
  if (!parts) return "not a number";

  const fraction = parts[2] ?? parts[3] ?? "";
  const written = ((parts[1] ?? "") + fraction).replace(/^0+/, "");
  if (cleaned.startsWith("-") || written === "") return "not greater than 0";
  const exponent = Number(parts[4] ?? 0) - fraction.length;
  const largestPlace = written.length - 1 + exponent;
  if (written.length > MOST_DIGITS || Math.abs(largestPlace) > MOST_DIGITS) return "too many digits";

  return exponent > 0
    ? { digits: BigInt(written) * 10n ** BigInt(exponent), places: 0 }
    : { digits: BigInt(written), places: -exponent };
}

/** For numbers that the exchange publishes, and for those that were checked before. */
export function decimal(text: string): Decimal {
  const value = readPositive(text);
  if (typeof value === "string") throw new RangeError(`${text} is ${value}`);
  return value;
}

function align(a: Decimal, b: Decimal): [bigint, bigint, number] {
  const places = Math.max(a.places, b.places);
  return [a.digits * 10n ** BigInt(places - a.places), b.digits * 10n ** BigInt(places - b.places), places];
}

export function compare(a: Decimal, b: Decimal): number {
  const [left, right] = align(a, b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function add(a: Decimal, b: Decimal): Decimal {
  const [left, right, places] = align(a, b);
  return { digits: left + right, places };
}

export function subtract(a: Decimal, b: Decimal): Decimal {
  const [left, right, places] = align(a, b);
  return { digits: left - right, places };
}

export function multiply(a: Decimal, b: Decimal): Decimal {
  return { digits: a.digits * b.digits, places: a.places + b.places };
}

export function remainder(a: Decimal, b: Decimal): Decimal {
  const [left, right, places] = align(a, b);
  return { digits: left % right, places };
}

/** How many whole units it takes to reach the goal. */
export function unitsToReach(goal: Decimal, unit: Decimal): bigint {
  const [whole, part] = align(goal, unit);
  return (whole + part - 1n) / part;
}

/** Writes 0.00100 as 0.001. */
export function format({ digits, places }: Decimal): string {
  const sign = digits < 0n ? "-" : "";
  const text = String(digits < 0n ? -digits : digits).padStart(places + 1, "0");
  const whole = text.slice(0, text.length - places);
  const fraction = text.slice(text.length - places).replace(/0+$/, "");
  return sign + (places && fraction ? `${whole}.${fraction}` : whole);
}

export function toNumber(value: Decimal): number {
  return Number(format(value));
}
