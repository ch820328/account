import { TRPCError } from "@trpc/server";
import { z } from "zod";

/** Non-negative decimal string (e.g. "123", "123.45"). */
export const decimalSchema = z.string().regex(/^\d+(\.\d+)?$/, "金額格式不正確");

/** Signed decimal string (allows leading "-"). */
export const signedDecimalSchema = z.string().regex(/^-?\d+(\.\d+)?$/, "金額格式不正確");

/** ISO date string "YYYY-MM-DD". */
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式須為 YYYY-MM-DD");

/** Year-month key "YYYY-MM". */
export const monthKeySchema = z.string().regex(/^\d{4}-\d{2}$/, "月份格式須為 YYYY-MM");

/** Hex color string "#rgb" .. "#rrggbbaa". */
export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{3,8}$/, "色碼格式不正確");

/** Throw a typed TRPC `NOT_FOUND` error when a row does not exist or is not owned by the caller. */
export function assertFound<T>(row: T | null | undefined, message = "找不到指定資料"): T {
  if (row == null) {
    throw new TRPCError({ code: "NOT_FOUND", message });
  }
  return row;
}
