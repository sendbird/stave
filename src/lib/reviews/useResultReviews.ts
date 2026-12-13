import { useTranslation } from "@/i18n";
import { i18n } from "@/i18n/runtime";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useAppStore } from "@/store/app.store";
import type { ListResultReviewsArgs, ResultReviewPage } from "./result-review";
import {
  getResultReviewRevision,
  invalidateResultReviews,
  listResultReviews,
  subscribeResultReviews,
} from "./result-review-client";

const EMPTY: ResultReviewPage = { results: [], total: 0, hasMore: false };

export async function loadReviewPages(args: ListResultReviewsArgs, cancelled: () => boolean) {
  const first = await listResultReviews(args);
  if (!first.hasMore) return first;
  const results = [...first.results];
  let more: boolean = first.hasMore;
  while (more && !cancelled()) {
    const page = await listResultReviews({ ...args, offset: (args.offset ?? 0) + results.length });
    if (!page.results.length) break;
    results.push(...page.results);
    more = page.hasMore;
  }
  return { ...first, results, hasMore: more };
}

export function useResultReviews(args: ListResultReviewsArgs = {}, allPages = false) {
  useTranslation();
  const key = JSON.stringify(args);
  const revision = useSyncExternalStore(
    subscribeResultReviews,
    getResultReviewRevision,
    getResultReviewRevision,
  );
  // Result rows are written when a terminal notification is ingested, so a
  // new notification is the refresh signal. Subscribe to a primitive derived
  // from the list rather than the array: reads, snoozes and prunes elsewhere
  // in the app must not re-query every mounted result list.
  const notificationSignal = useAppStore(
    (state) =>
      `${state.notifications.length}:${state.notifications[0]?.id ?? ""}`,
  );
  const [state, setState] = useState({
    key,
    page: EMPTY,
    loading: true,
    loaded: false,
    error: "",
  });
  useEffect(() => {
    let cancelled = false;
    setState((current) => ({
      key,
      page: current.key === key ? current.page : EMPTY,
      loading: true,
      // A refresh of the same query keeps its answer, including a failure,
      // until the next one arrives; a new query starts over.
      loaded: current.key === key ? current.loaded : false,
      error: current.key === key ? current.error : "",
    }));
    const query = JSON.parse(key) as ListResultReviewsArgs;
    const request = allPages ? loadReviewPages(query, () => cancelled) : listResultReviews(query);
    void request.then(
      (page) => {
        if (!cancelled)
          setState({ key, page, loading: false, loaded: true, error: "" });
      },
      (error: unknown) => {
        if (!cancelled)
          setState((current) => ({
            ...current,
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : i18n.t("sourceControl:useResultReviews.couldNotLoadResultReviews"),
          }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, revision, notificationSignal, allPages]);
  useEffect(() => {
    const refresh = () => invalidateResultReviews();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  return state.key === key
    ? { ...state, refresh: invalidateResultReviews }
    : {
        key,
        page: EMPTY,
        loading: true,
        loaded: false,
        error: "",
        refresh: invalidateResultReviews,
      };
}
