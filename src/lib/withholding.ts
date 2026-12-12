/**
 * Korean withholding tax (원천징수) for the payment shapes a freelancer or a small
 * business actually meets in Korea.
 *
 * Rules implemented (rates as used in 2026 practice):
 *  - business (사업소득, 인적용역 3.3%): 3% income tax + 0.3% local income tax on the supply value
 *  - other (기타소득, 원고료·강연료): 60% necessary expenses by default, 20% income tax
 *    + 2% local income tax on the remaining 40% → 8.8% of gross
 *  - interest_dividend (이자·배당소득): 14% + 1.4%
 *  - daily_worker (일용근로): 6% on the part above 150,000 KRW per day, 55% tax credit,
 *    so 2.7% of the excess, + 10% local income tax
 *  - VAT 10%: the tax is withheld on the supply value (공급가액), not on the VAT
 *  - withholding amounts are floored below 10 KRW (10원 미만 절사)
 *
 * This is a calculator, not tax advice. Rates and expense ratios change with the tax law.
 */

export type IncomeType = "business" | "other" | "interest_dividend" | "daily_worker";

export interface WithholdingInput {
  amount: number;
  incomeType: IncomeType;
  amountIncludesVat?: boolean;
  vatRate?: number;
  expenseRate?: number;
  roundTo?: 1 | 10;
}

export interface WithholdingBreakdown {
  amount_including_vat: number;
  supply_value: number;
  vat: number;
  tax_base: number;
  income_tax: number;
  local_income_tax: number;
  total_withheld: number;
  net_payment: number;
}

export interface WithholdingResult extends WithholdingBreakdown {
  input: {
    amount: number;
    currency: "KRW";
    income_type: IncomeType;
    amount_includes_vat: boolean;
  };
  rates: {
    income_tax_rate: number;
    local_income_tax_rate: number;
    effective_withholding_rate: number;
    vat_rate: number;
    expense_rate: number | null;
    daily_worker_deduction: number | null;
  };
  rounding: string;
  notes: string[];
}

const INCOME_TYPE_LABEL: Record<IncomeType, string> = {
  business: "사업소득 (business income, 3.3%)",
  other: "기타소득 (other income, 8.8% after 60% expenses)",
  interest_dividend: "이자·배당소득 (interest/dividend, 15.4%)",
  daily_worker: "일용근로소득 (daily worker, 2.7% above 150,000 KRW/day)",
};

const DAILY_WORKER_DEDUCTION = 150_000;

function floorTo(value: number, roundTo: 1 | 10): number {
  if (roundTo === 1) return Math.floor(value);
  return Math.floor(value / 10) * 10;
}

function assertAmount(amount: unknown): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) throw new Error('"amount" must be a number in KRW');
  if (n < 0) throw new Error('"amount" must be zero or positive');
  if (n > 1_000_000_000_000) throw new Error('"amount" is out of range (max 1 trillion KRW)');
  return n;
}

function splitVat(amount: number, vatRate: number, amountIncludesVat: boolean) {
  if (!amountIncludesVat || vatRate <= 0) {
    return { supplyValue: Math.round(amount), vat: 0 };
  }
  const supplyValue = Math.round(amount / (1 + vatRate));
  return { supplyValue, vat: Math.round(amount) - supplyValue };
}

export function calcWithholding(input: WithholdingInput): WithholdingResult {
  const amount = assertAmount(input.amount);
  const incomeType = input.incomeType;
  if (!(incomeType in INCOME_TYPE_LABEL)) {
    throw new Error(`"incomeType" must be one of: ${Object.keys(INCOME_TYPE_LABEL).join(", ")}`);
  }
  const vatRate = input.vatRate ?? 0.1;
  const amountIncludesVat = input.amountIncludesVat ?? false;
  const roundTo = input.roundTo ?? 10;
  const { supplyValue, vat } = splitVat(amount, vatRate, amountIncludesVat);

  let taxBase = supplyValue;
  let incomeTaxRate = 0.03;
  let expenseRate: number | null = null;
  let dailyDeduction: number | null = null;
  const notes: string[] = [];

  switch (incomeType) {
    case "business":
      incomeTaxRate = 0.03;
      break;
    case "interest_dividend":
      incomeTaxRate = 0.14;
      break;
    case "other": {
      expenseRate = input.expenseRate ?? 0.6;
      if (expenseRate < 0 || expenseRate >= 1) throw new Error('"expenseRate" must be in [0, 1)');
      taxBase = Math.round(supplyValue * (1 - expenseRate));
      incomeTaxRate = 0.2;
      notes.push(
        `Other income keeps ${(expenseRate * 100).toFixed(0)}% as necessary expenses (필요경비), so the tax base is ${(100 - expenseRate * 100).toFixed(0)}% of the payment.`,
      );
      break;
    }
    case "daily_worker": {
      dailyDeduction = DAILY_WORKER_DEDUCTION;
      taxBase = Math.max(0, supplyValue - DAILY_WORKER_DEDUCTION);
      incomeTaxRate = 0.06 * 0.45;
      notes.push(
        "Daily worker income: 150,000 KRW per day is deducted, 6% is applied to the rest, and 55% of that tax is credited back.",
      );
      break;
    }
  }

  const incomeTax = floorTo(taxBase * incomeTaxRate, roundTo);
  const localIncomeTax = floorTo(incomeTax * 0.1, roundTo);
  const totalWithheld = incomeTax + localIncomeTax;
  const netPayment = Math.round(amount) - totalWithheld;

  if (amountIncludesVat && vatRate > 0) {
    notes.push(
      `The payment includes VAT: supply value ${supplyValue.toLocaleString("en-US")} KRW + VAT ${vat.toLocaleString("en-US")} KRW. Withholding applies to the supply value only.`,
    );
  }
  if (roundTo === 10) {
    notes.push("Withheld amounts are floored below 10 KRW (10원 미만 절사).");
  }
  notes.push(`${INCOME_TYPE_LABEL[incomeType]}.`);

  return {
    input: {
      amount,
      currency: "KRW",
      income_type: incomeType,
      amount_includes_vat: amountIncludesVat,
    },
    supply_value: supplyValue,
    vat,
    amount_including_vat: Math.round(amount),
    tax_base: Math.round(taxBase),
    income_tax: incomeTax,
    local_income_tax: localIncomeTax,
    total_withheld: totalWithheld,
    net_payment: netPayment,
    rates: {
      income_tax_rate: Number(incomeTaxRate.toFixed(6)),
      local_income_tax_rate: 0.1,
      effective_withholding_rate: amount > 0 ? Number(((totalWithheld / amount) * 100).toFixed(4)) : 0,
      vat_rate: amountIncludesVat ? vatRate : 0,
      expense_rate: expenseRate,
      daily_worker_deduction: dailyDeduction,
    },
    rounding: roundTo === 10 ? "floor to 10 KRW (10원 미만 절사)" : "floor to 1 KRW",
    notes,
  };
}

export interface ReverseInput extends Omit<WithholdingInput, "amount"> {
  netAmount: number;
}

export interface ReverseResult extends WithholdingResult {
  requested_net: number;
  matched_net: number;
  difference: number;
  exact_match: boolean;
  method: string;
}

/**
 * Finds the gross payment that leaves the requested net amount after withholding.
 * The withheld tax is floored to 10 KRW, so several gross amounts can produce the same
 * net; this returns the smallest gross that reaches the requested net.
 */
export function reverseWithholding(input: ReverseInput): ReverseResult {
  const target = assertAmount(input.netAmount);
  const roundTo = input.roundTo ?? 10;
  const vatRate = input.vatRate ?? 0.1;
  const amountIncludesVat = input.amountIncludesVat ?? false;

  const net = (gross: number) => calcWithholding({ ...input, amount: gross, roundTo }).net_payment;

  // Analytic estimate of the supply value. The tax is rounded down to 10 KRW, so the net
  // saw-tooths around this estimate; we refine by scanning a narrow window around it.
  let estimatedSupply: number;
  switch (input.incomeType) {
    case "business":
      estimatedSupply = target / (1 - 0.033);
      break;
    case "interest_dividend":
      estimatedSupply = target / (1 - 0.154);
      break;
    case "other": {
      const effectiveRate = 0.2 * 1.1 * (1 - (input.expenseRate ?? 0.6));
      estimatedSupply = target / (1 - effectiveRate);
      break;
    }
    case "daily_worker": {
      // net ≈ gross - 1.1 × 0.027 × (gross - 150,000) = 0.9703 × gross + 4,455
      estimatedSupply = (target - 4_455) / 0.9703;
      break;
    }
    default:
      estimatedSupply = target;
  }
  const scale = amountIncludesVat ? 1 + vatRate : 1;
  const estimate = Math.max(target, Math.round(estimatedSupply * scale));

  const findExact = (center: number, radius: number): number | null => {
    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestIsRound = false;
    const scan = (g: number) => {
      if (g < 0) return;
      if (net(g) !== target) return;
      const distance = Math.abs(g - center);
      const isRound = roundTo === 10 ? g % 10 === 0 : true;
      if (distance < bestDistance || (distance === bestDistance && isRound && !bestIsRound)) {
        best = g;
        bestDistance = distance;
        bestIsRound = isRound;
      }
    };
    for (let offset = 0; offset <= radius; offset += 1) {
      scan(center + offset);
      if (offset > 0) scan(center - offset);
    }
    return best;
  };

  let gross = findExact(estimate, 3_000);
  if (gross === null) gross = findExact(estimate, 200_000);
  if (gross === null) {
    // No gross reaches the target exactly (possible for tiny or unreachable nets);
    // return the closest net we can produce.
    let bestGross = Math.max(0, Math.round(estimate));
    let bestDiff = Math.abs(net(bestGross) - target);
    for (let offset = 1; offset <= 50_000; offset += 1) {
      for (const g of [bestGross + offset, bestGross - offset]) {
        if (g < 0) continue;
        const d = Math.abs(net(g) - target);
        if (d < bestDiff) {
          bestDiff = d;
          bestGross = g;
        }
      }
      if (bestDiff === 0) break;
    }
    gross = bestGross;
  }

  const result = calcWithholding({ ...input, amount: gross, roundTo });
  const diff = result.net_payment - target;

  return {
    ...result,
    requested_net: target,
    matched_net: result.net_payment,
    difference: diff,
    exact_match: diff === 0,
    method:
      "Reverse withholding: an analytic estimate of the gross is refined by scanning nearby amounts, " +
      "because the withheld tax is floored to 10 KRW and several gross values give the same net. " +
      "The amount closest to the estimate is returned, preferring a multiple of 10 KRW.",
  };
}
