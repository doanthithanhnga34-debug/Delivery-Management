import { shipperSheetConfigs } from "@/server/config/shipperSheet.config";
import { createGoogleSheetsClient } from "@/server/integrations/googleSheet/googleSheet.client";
import { SaveTicketInput, Ticket } from "@/types/ticket.types";
import { mapSheetRowToTicket } from "./ticket.mapper";
import { columnNumberToLetter } from "@/server/integrations/googleSheet/googleSheet.config";
import { getTicketDateRange } from "@/utils/date";

const spreadsheetId = process.env.GOOGLE_SPREADSHEET_SHIPPER_ID;

export async function saveTicketToSheet(input: SaveTicketInput) {
  if (!spreadsheetId) {
    throw new Error("Missing GOOGLE_SHEETS_SHIPPER_TEST_ID");
  }
  const config = shipperSheetConfigs[input.shipperName.toUpperCase()];
  if (!config) {
    throw new Error("Shipper configuration not found");
  }
  const rows = Array(config.totalColumns).fill("");

  const timestamp = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date())
    .replace(",", "");

  rows[config.timestampColumn] = timestamp;
  rows[config.contentColumn] = input.content;
  rows[config.shippingFeeColumn] = input.shippingFee;
  rows[config.otherFeeColumn] = input.otherFee;
  rows[config.ticketId] = input.ticketId;

  const sheets = createGoogleSheetsClient();
  const escapedName = config.sheetName.replace(/'/g, "''");

  const response = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `'${escapedName}'!A:L`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: {
      values: [rows],
    },
  });

  return {
    success: true,
    sheetName: config.sheetName,
    updatedRange: response.data.updates?.updatedRange ?? null,
  };
}

const TIMEZONE_OFFSET_MS = 7 * 60 * 60 * 1000;

function parseSheetDate(value: string): Date | null {
  const match = value
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);

  if (!match) return null;

  const [, d, m, y, h, min, s = "0"] = match;

  const day = Number(d);
  const month = Number(m);
  const year = Number(y);
  const hour = Number(h);
  const minute = Number(min);
  const second = Number(s);

  const localDate = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second),
  );

  if (
    localDate.getUTCFullYear() !== year ||
    localDate.getUTCMonth() !== month - 1 ||
    localDate.getUTCDate() !== day ||
    localDate.getUTCHours() !== hour ||
    localDate.getUTCMinutes() !== minute ||
    localDate.getUTCSeconds() !== second
  ) {
    return null;
  }

  return new Date(localDate.getTime() - TIMEZONE_OFFSET_MS);
}

export async function getTicketSheet(shipperCode: string): Promise<Ticket[]> {
  const startedAt = performance.now();

  if (!spreadsheetId) {
    throw new Error("Missing GOOGLE_SPREADSHEET_SHIPPER_ID");
  }

  const normalizedCode = shipperCode.trim().toUpperCase();
  const config = shipperSheetConfigs[normalizedCode];

  if (!config) {
    throw new Error("Không tìm thấy cấu hình shipper.");
  }

  const sheets = createGoogleSheetsClient();
  const escapedSheetName = config.sheetName.replace(/'/g, "''");

  const timestampColumn = columnNumberToLetter(config.timestampColumn + 1);

  const timestampStartedAt = performance.now();

  const timestampResponse = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${escapedSheetName}'!${timestampColumn}2:${timestampColumn}`,
    valueRenderOption: "FORMATTED_VALUE",
  });

  const timestampFetchMs = performance.now() - timestampStartedAt;

  const dateRows = timestampResponse.data.values ?? [];

  const { from, to } = getTicketDateRange();

  const matchingRowNumbers = new Set<number>();

  let firstRow = Infinity;
  let lastRow = -Infinity;
  let invalidDates = 0;
  let outsideRange = 0;

  const filterStartedAt = performance.now();

  for (let index = dateRows.length - 1; index >= 0; index--) {
    const value = String(dateRows[index]?.[0] ?? "");
    const date = parseSheetDate(value);

    if (!date) {
      invalidDates++;
      continue;
    }

    const timestamp = date.getTime();
    if (timestamp < from) {
      outsideRange++;
      break;
    }
    if (timestamp > to) {
      outsideRange++;
      continue;
    }

    const rowNumber = index + 2;

    matchingRowNumbers.add(rowNumber);

    if (rowNumber < firstRow) {
      firstRow = rowNumber;
    }

    if (rowNumber > lastRow) {
      lastRow = rowNumber;
    }
  }

  const filterMs = performance.now() - filterStartedAt;

  console.log("[TICKET_FILTER_DEBUG]", {
    shipperCode: normalizedCode,
    totalRows: dateRows.length,
    invalidDates,
    outsideRange,
    matchedRows: matchingRowNumbers.size,
    firstRow,
    lastRow,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  });

  if (matchingRowNumbers.size === 0) {
    return [];
  }
  const lastColumn = columnNumberToLetter(config.totalColumns);

  const dataStartedAt = performance.now();

  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${escapedSheetName}'!A${firstRow}:${lastColumn}${lastRow}`,
    valueRenderOption: "FORMATTED_VALUE",
  });

  const dataFetchMs = performance.now() - dataStartedAt;

  const rows = response.data.values ?? [];
  const tickets: Ticket[] = [];

  const mappingStartedAt = performance.now();

  for (let index = 0; index < rows.length; index++) {
    const rowNumber = firstRow + index;

    if (!matchingRowNumbers.has(rowNumber)) {
      continue;
    }

    const row = rows[index].map((value) => String(value ?? ""));

    const ticket = mapSheetRowToTicket({
      row,
      rowNumber,
      shipperCode: normalizedCode,
      config,
    });

    if (ticket) {
      tickets.push(ticket);
    }
  }

  const mappingMs = performance.now() - mappingStartedAt;

  console.log("[TICKET_SHEET_PERFORMANCE]", {
    shipperCode: normalizedCode,
    totalTimestampRows: dateRows.length,
    matchedRows: matchingRowNumbers.size,
    fetchedRows: rows.length,
    totalTickets: tickets.length,

    timestampFetchMs: Math.round(timestampFetchMs),
    filterMs: Math.round(filterMs),
    dataFetchMs: Math.round(dataFetchMs),
    mappingMs: Math.round(mappingMs),

    totalMs: Math.round(performance.now() - startedAt),
  });

  return tickets;
}
