import { AnalyzedTicket } from "@/types/ticket.types";
import { getTicketHistoryKey } from "@/utils/ticketHistory.key";
import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
const EMPTY_TICKETS: AnalyzedTicket[] = [];
const DEDUPING_INTERVAL = 15_000;

interface TicketApiResponse {
  success: boolean;
  data?: AnalyzedTicket[];
  message?: string;
}

async function fetchTickets(url: string): Promise<AnalyzedTicket[]> {
  const response = await fetch(url, {
    cache: "no-store",
  });

  const result = (await response.json()) as TicketApiResponse;

  if (!response.ok || !result.success) {
    throw new Error(result.message || "Không thể tải lịch sử phiếu.");
  }

  return Array.isArray(result.data) ? result.data : [];
}

export function useTicketHistory(shipperName: string) {
  const name = shipperName.trim().toUpperCase();

  const key = getTicketHistoryKey(name);

  const { data, error, isLoading, isValidating, mutate } = useSWR<
    AnalyzedTicket[],
    Error
  >(key, fetchTickets, {
    dedupingInterval: DEDUPING_INTERVAL,

    revalidateOnFocus: false,
    revalidateOnReconnect: true,
    revalidateIfStale: true,

    refreshInterval: 0,

    shouldRetryOnError: false,
    keepPreviousData: false,
  });

  const refetch = useCallback(async (): Promise<void> => {
    if (!key) return;

    try {
      await mutate(() => fetchTickets(key), {
        populateCache: true,
        revalidate: false,
        throwOnError: true,
      });
    } catch (err) {
      console.error("[REFRESH_TICKETS_ERROR]", err);
      throw err;
    }
  }, [key, mutate]);

  return {
    tickets: data ?? EMPTY_TICKETS,
    isLoading,
    isValidating,
    error: error?.message ?? null,
    refetch,
  };
}
