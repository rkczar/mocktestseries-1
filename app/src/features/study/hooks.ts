/** Study endpoints (website parity): saved questions, report, analytics. */
import type { AnalyticsResponse, ReportQuestionRequest, ReportQuestionResponse, SavedQuestionsResponse, SetSavedResponse } from '@mts/api-contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api';

const qid = (id: string) => `/questions/${encodeURIComponent(id)}`;

export const useSavedQuestions = (examId: string | null) =>
  useQuery({ queryKey: ['saved', examId], queryFn: ({ signal }) => apiFetch<SavedQuestionsResponse>(`/saved${examId ? `?examId=${encodeURIComponent(examId)}` : ''}`, { signal }) });

export const useAnalytics = (examId: string | null) =>
  useQuery({ queryKey: ['analytics', examId], queryFn: ({ signal }) => apiFetch<AnalyticsResponse>(`/analytics${examId ? `?examId=${encodeURIComponent(examId)}` : ''}`, { signal }) });

/** Idempotent bookmark (PUT {saved}); refreshes the Saved list afterwards. */
export function useSetSaved(questionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (saved: boolean) => apiFetch<SetSavedResponse>(`${qid(questionId)}/saved`, { method: 'PUT', body: { saved } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['saved'] }),
  });
}

export function useReportQuestion(questionId: string) {
  return useMutation({
    mutationFn: (body: ReportQuestionRequest) => apiFetch<ReportQuestionResponse>(`${qid(questionId)}/report`, { method: 'POST', body }),
  });
}
