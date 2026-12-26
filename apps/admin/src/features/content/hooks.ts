import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  deleteFaq,
  discardDraft,
  fetchFaqs,
  fetchPage,
  fetchPages,
  publishDraft,
  reorderFaqs,
  saveDraft,
  saveFaq,
  setFaqStatus,
} from "./api";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input"].includes(err.message) && count < 1;

export const usePages = () =>
  useQuery({ queryKey: ["content-pages"], queryFn: fetchPages, retry: noRetry });
export const usePage = (key: string, locale: string) =>
  useQuery({
    queryKey: ["content-page", key, locale],
    queryFn: () => fetchPage(key, locale),
    retry: noRetry,
  });
export const useFaqs = () =>
  useQuery({ queryKey: ["content-faqs"], queryFn: fetchFaqs, retry: noRetry });

function useRefresh(prefix: "content-page" | "content-faqs", doneKey: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return async () => {
    done(doneKey);
    await qc.invalidateQueries({ queryKey: [prefix] });
    if (prefix === "content-page") await qc.invalidateQueries({ queryKey: ["content-pages"] });
  };
}

export const useSaveDraft = () =>
  useMutation({
    mutationFn: saveDraft,
    onSuccess: useRefresh("content-page", "content.draftSaved"),
  });
export const useDiscardDraft = () =>
  useMutation({
    mutationFn: discardDraft,
    onSuccess: useRefresh("content-page", "content.draftDiscarded"),
  });
export const usePublishDraft = () =>
  useMutation({
    mutationFn: publishDraft,
    onSuccess: useRefresh("content-page", "content.published"),
  });
export const useSaveFaq = () =>
  useMutation({ mutationFn: saveFaq, onSuccess: useRefresh("content-faqs", "content.faqSaved") });
export const useSetFaqStatus = () =>
  useMutation({
    mutationFn: setFaqStatus,
    onSuccess: useRefresh("content-faqs", "content.faqStatus"),
  });
export const useDeleteFaq = () =>
  useMutation({
    mutationFn: deleteFaq,
    onSuccess: useRefresh("content-faqs", "content.faqDeleted"),
  });
export const useReorderFaqs = () =>
  useMutation({
    mutationFn: reorderFaqs,
    onSuccess: useRefresh("content-faqs", "content.faqsReordered"),
  });
