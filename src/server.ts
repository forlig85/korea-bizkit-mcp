/**
 * Korea BizKit MCP server — tool definitions.
 *
 * Tools:
 *   validate_business_number   사업자등록번호 format + checksum
 *   calc_withholding_tax       원천징수 계산 (사업소득·기타소득·이자배당·일용근로, VAT 포함)
 *   reverse_withholding_tax    실수령액에서 세전 금액 역산
 *   business_days              영업일 계산 (공휴일·대체공휴일·주말)
 *
 * No network calls, no stored personal data. All computation happens in-process.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { validateBusinessNumber } from "./lib/brn.js";
import { calcWithholding, reverseWithholding, type IncomeType } from "./lib/withholding.js";
import {
  addBusinessDays,
  countBusinessDays,
  describeDay,
  nextBusinessDay,
  holidaysInYear,
  supportedYears,
  type CalendarMode,
} from "./lib/businessDays.js";
import { parseDate, todayKST } from "./lib/dates.js";
import { DATASET_VERSION } from "./data/holidays.js";

export const SERVER_NAME = "korea-bizkit";
export const SERVER_VERSION = "1.0.0";

const DISCLAIMER =
  "Utility calculation provided AS-IS, without any legal, tax, accounting or financial warranty. " +
  "Confirm statutory deadlines and tax treatment with the official source or a licensed professional.";

const INCOME_TYPE = z
  .enum(["business", "other", "interest_dividend", "daily_worker"])
  .describe(
    "business = 사업소득 3.3% | other = 기타소득 8.8% (60% expenses) | interest_dividend = 이자·배당 15.4% | daily_worker = 일용근로 2.7% above 150,000 KRW/day",
  );

const CALENDAR = z
  .enum(["kr", "kr_sat_half", "none"])
  .describe("kr = Sunday and Saturday off with Korean public holidays | kr_sat_half = Sunday off | none = no weekend rule");

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function ok(value: unknown) {
  return { content: [{ type: "text" as const, text: json(value) }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: json({ error: message }) }],
    isError: true,
  };
}

export function buildServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION, title: "Korea BizKit" },
    {
      instructions:
        "Korean business utilities for agents: validate a 사업자등록번호 offline, compute or reverse " +
        "Korean withholding tax (3.3% / 8.8% / 15.4% / daily worker) with optional 10% VAT, and do " +
        "business-day arithmetic that knows Korean public holidays 2023-2027. " +
        `Holiday dataset ${DATASET_VERSION}. All amounts are KRW.`,
    },
  );

  /* 1 ---------------------------------------------------------------- */
  server.registerTool(
    "validate_business_number",
    {
      title: "Validate Korean business registration number (사업자등록번호)",
      description:
        "Validates the 10-digit Korean business registration number (사업자등록번호) offline: " +
        "normalizes it, checks the 3-2-5 format and the official checksum, and returns the formatted " +
        "number. This is NOT an NTS 휴폐업 조회; business status is not verified.",
      inputSchema: {
        businessNumber: z
          .string()
          .describe("Business registration number in any format, e.g. 123-45-67890, 1234567890, or with spaces"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ businessNumber }) => {
      try {
        return ok({ ...validateBusinessNumber(businessNumber), disclaimer: DISCLAIMER });
      } catch (error) {
        return fail(error);
      }
    },
  );

  /* 2 ---------------------------------------------------------------- */
  server.registerTool(
    "calc_withholding_tax",
    {
      title: "Calculate Korean withholding tax (원천징수)",
      description:
        "Computes Korean withholding tax for a payment: 사업소득 3.3%, 기타소득 8.8% (adjustable 필요경비), " +
        "이자·배당 15.4%, or 일용근로 (2.7% above 150,000 KRW/day). Handles 10% VAT so tax is withheld on " +
        "the supply value, and returns income tax, local income tax, total withheld, and net payment in KRW.",
      inputSchema: {
        amount: z.number().describe("Payment amount in KRW (the amount on the invoice or contract)"),
        incomeType: INCOME_TYPE,
        amountIncludesVat: z
          .boolean()
          .optional()
          .describe("true when the amount already includes 10% VAT (default false)"),
        vatRate: z.number().min(0).max(0.3).optional().describe("VAT rate, default 0.1"),
        expenseRate: z
          .number()
          .min(0)
          .max(0.99)
          .optional()
          .describe("Necessary-expense ratio for other income (기타소득 필요경비율), default 0.6"),
        roundTo: z
          .union([z.literal(1), z.literal(10)])
          .optional()
          .describe("Round withheld tax down to 1 or 10 KRW, default 10"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok({
          ...calcWithholding({
            amount: args.amount,
            incomeType: args.incomeType as IncomeType,
            amountIncludesVat: args.amountIncludesVat,
            vatRate: args.vatRate,
            expenseRate: args.expenseRate,
            roundTo: args.roundTo as 1 | 10 | undefined,
          }),
          disclaimer: DISCLAIMER,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  /* 3 ---------------------------------------------------------------- */
  server.registerTool(
    "reverse_withholding_tax",
    {
      title: "Reverse Korean withholding tax (역산: net → gross)",
      description:
        "Finds the gross payment that leaves a requested net amount (실수령액) after Korean withholding. " +
        "Same income types and VAT handling as calc_withholding_tax. Returns the gross, the exact breakdown, " +
        "and whether the requested net is reachable to the won.",
      inputSchema: {
        netAmount: z.number().describe("Net amount the recipient must receive, in KRW"),
        incomeType: INCOME_TYPE,
        amountIncludesVat: z.boolean().optional().describe("true when the gross includes 10% VAT (default false)"),
        vatRate: z.number().min(0).max(0.3).optional(),
        expenseRate: z.number().min(0).max(0.99).optional(),
        roundTo: z.union([z.literal(1), z.literal(10)]).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok({
          ...reverseWithholding({
            netAmount: args.netAmount,
            incomeType: args.incomeType as IncomeType,
            amountIncludesVat: args.amountIncludesVat,
            vatRate: args.vatRate,
            expenseRate: args.expenseRate,
            roundTo: args.roundTo as 1 | 10 | undefined,
          }),
          disclaimer: DISCLAIMER,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  /* 4 ---------------------------------------------------------------- */
  server.registerTool(
    "business_days",
    {
      title: "Korean business-day calculator (영업일 계산)",
      description:
        "Business-day arithmetic with Korean public holidays (2023-2027) and substitute holidays. " +
        "operation=add: move N business days from a date | count: business days between two dates | " +
        "next: the next business day | check: whether a date is a business day. Defaults to today in KST.",
      inputSchema: {
        operation: z.enum(["add", "count", "next", "check"]).describe("What to compute"),
        startDate: z
          .string()
          .optional()
          .describe("Start date YYYY-MM-DD (default: today in KST)"),
        toDate: z.string().optional().describe("End date for operation=count, YYYY-MM-DD"),
        businessDays: z
          .number()
          .int()
          .min(-3660)
          .max(3660)
          .optional()
          .describe("Number of business days to add for operation=add (negative goes backwards)"),
        calendar: CALENDAR.optional(),
        inclusive: z
          .boolean()
          .optional()
          .describe("For count: include both end dates (default true)"),
        includeToday: z
          .boolean()
          .optional()
          .describe("For next: return the start date itself when it is a business day (default false)"),
        extraClosedDates: z
          .array(z.string())
          .optional()
          .describe("Additional closed dates (YYYY-MM-DD), e.g. a company shutdown"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const options = { calendar: args.calendar as CalendarMode | undefined, extraClosedDates: args.extraClosedDates };
        const start = args.startDate ? parseDate(args.startDate, "startDate") : todayKST();
        const meta = {
          calendar: args.calendar ?? "kr",
          dataset_version: DATASET_VERSION,
          supported_years: supportedYears(),
        };

        switch (args.operation) {
          case "add": {
            const count = args.businessDays ?? 0;
            return ok({ operation: "add", ...addBusinessDays(start, count, options), ...meta });
          }
          case "count": {
            if (!args.toDate) throw new Error('"toDate" is required for operation=count');
            const to = parseDate(args.toDate, "toDate");
            return ok({
              operation: "count",
              ...countBusinessDays(start, to, { ...options, inclusive: args.inclusive }),
              ...meta,
            });
          }
          case "next":
            return ok({ operation: "next", ...nextBusinessDay(start, { ...options, includeToday: args.includeToday }), ...meta });
          case "check":
            return ok({ operation: "check", ...describeDay(start, options), ...meta });
          default:
            throw new Error('"operation" must be add, count, next or check');
        }
      } catch (error) {
        return fail(error);
      }
    },
  );

  return server;
}

export { holidaysInYear };
