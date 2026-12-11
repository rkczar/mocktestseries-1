/** Typed React Query hooks over the mobile API v1 contract. */
import type {
  AttemptsResponse, ConfigResponseV2, EnrollResponse, DashboardResponseV2, PaymentHistoryResponse, StartTrialResponse, DevicesResponse, EntitlementsResponse, ExamsResponse, LeaderboardResponse,
  MeResponse, NotificationsResponse, PlansResponse, PushPreferences, ResultResponse, ReviewResponse, TestDetailResponse, TestKind, TestsResponse,
} from '@mts/api-contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api';

export const useConfig = () =>
  useQuery({ queryKey: ['config'], queryFn: ({ signal }) => apiFetch<ConfigResponseV2>('/config', { auth: false, signal }), staleTime: 5 * 60_000 });

export const useMe = (enabled = true) => useQuery({ queryKey: ['me'], queryFn: ({ signal }) => apiFetch<MeResponse>('/me', { signal }), enabled });

export const useExams = () => useQuery({ queryKey: ['exams'], queryFn: ({ signal }) => apiFetch<ExamsResponse>('/exams', { signal }) });

/** Active exam id: the server's choice, else the first enrolled exam. */
export function useActiveExamId(): string | null {
  const { data } = useExams();
  return data?.activeExamId ?? data?.exams.find((e) => e.enrolled)?.id ?? null;
}

const qs = (o: Record<string, string | null | undefined>) => {
  const s = Object.entries(o)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
    .join('&');
  return s ? `?${s}` : '';
};

/** `enabled` = false until the exam list has loaded, so a cold start fetches once (with the real examId), not twice. */
export const useDashboard = (examId: string | null, enabled = true) =>
  useQuery({ queryKey: ['dashboard', examId], queryFn: ({ signal }) => apiFetch<DashboardResponseV2>(`/dashboard${qs({ examId })}`, { signal }), enabled });

export const useTests = (examId: string | null, kind: TestKind) =>
  useQuery({ queryKey: ['tests', examId, kind], queryFn: ({ signal }) => apiFetch<TestsResponse>(`/tests${qs({ examId, kind })}`, { signal }), enabled: !!examId });

export const useTestDetail = (kind: string, id: string) =>
  useQuery({ queryKey: ['test', kind, id], queryFn: ({ signal }) => apiFetch<TestDetailResponse>(`/tests/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, { signal }) });

export const useAttempts = (examId: string | null) =>
  useInfiniteQuery({
    queryKey: ['attempts', examId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => apiFetch<AttemptsResponse>(`/attempts${qs({ examId, cursor: pageParam })}`, { signal }),
    getNextPageParam: (last) => last.nextCursor,
  });

export const useResult = (attemptId: string) =>
  useQuery({ queryKey: ['result', attemptId], queryFn: ({ signal }) => apiFetch<ResultResponse>(`/attempts/${encodeURIComponent(attemptId)}/result`, { signal }) });

export const useReview = (attemptId: string, enabled: boolean) =>
  useQuery({ queryKey: ['review', attemptId], queryFn: ({ signal }) => apiFetch<ReviewResponse>(`/attempts/${encodeURIComponent(attemptId)}/review`, { signal }), enabled, staleTime: Infinity });

export const useLeaderboard = (testKind: string, testId: string) =>
  useQuery({ queryKey: ['leaderboard', testKind, testId], queryFn: ({ signal }) => apiFetch<LeaderboardResponse>(`/leaderboard${qs({ testKind, testId })}`, { signal }) });

export const useEntitlements = () => useQuery({ queryKey: ['entitlements'], queryFn: ({ signal }) => apiFetch<EntitlementsResponse>('/entitlements', { signal }) });
export const usePlans = () => useQuery({ queryKey: ['plans'], queryFn: ({ signal }) => apiFetch<PlansResponse>('/plans', { signal }), staleTime: 10 * 60_000 });
export const useDevices = () => useQuery({ queryKey: ['devices'], queryFn: ({ signal }) => apiFetch<DevicesResponse>('/me/devices', { signal }) });

export const useNotifications = (enabled = true) =>
  useQuery({ queryKey: ['notifications'], queryFn: ({ signal }) => apiFetch<NotificationsResponse>('/notifications', { signal }), enabled, refetchInterval: 5 * 60_000 });

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => apiFetch<unknown>('/notifications/read', { method: 'POST', body: { ids } }),
    onMutate: (ids) => {
      qc.setQueryData<NotificationsResponse>(['notifications'], (old) =>
        old && {
          ...old,
          notifications: old.notifications.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)),
          unread: Math.max(0, old.unread - old.notifications.filter((n) => ids.includes(n.id) && !n.read).length),
        },
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export const usePushPreferences = () =>
  useQuery({ queryKey: ['push-preferences'], queryFn: ({ signal }) => apiFetch<PushPreferences>('/notifications/preferences', { signal }) });

/** Optimistic per-category toggle; the server's saved object wins. */
export function useUpdatePushPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<PushPreferences>) => apiFetch<PushPreferences>('/notifications/preferences', { method: 'PUT', body: patch }),
    onMutate: (patch) => {
      const prev = qc.getQueryData<PushPreferences>(['push-preferences']);
      if (prev) qc.setQueryData<PushPreferences>(['push-preferences'], { ...prev, ...patch });
      return { prev };
    },
    onError: (_e, _p, ctx) => ctx?.prev && qc.setQueryData(['push-preferences'], ctx.prev),
    onSuccess: (saved) => qc.setQueryData(['push-preferences'], saved),
  });
}

/** Switch active exam (and enroll first when needed). */
export function useSetActiveExam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ examId, enroll }: { examId: string; enroll: boolean }) => {
      if (enroll) await apiFetch(`/exams/${encodeURIComponent(examId)}/enroll`, { method: 'POST', body: {} });
      return apiFetch<unknown>('/exams/active', { method: 'PUT', body: { examId } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['exams'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['tests'] });
      qc.invalidateQueries({ queryKey: ['attempts'] });
    },
  });
}

/** Live CBT enrollment (POST /tests/LIVE/:id/enroll); never starts an attempt. Refreshes the detail + list. */
export function useEnrollLiveTest(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<EnrollResponse>(`/tests/LIVE/${encodeURIComponent(id)}/enroll`, { method: 'POST', body: {} }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['test', 'LIVE', id] }), qc.invalidateQueries({ queryKey: ['tests'] })]),
  });
}

/** Website unenrollExamAction: leave an exam (server returns the refreshed list). */
export function useUnenrollExam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (examId: string) => apiFetch<ExamsResponse>(`/exams/${encodeURIComponent(examId)}/enroll`, { method: 'DELETE' }),
    onSuccess: (list) => {
      qc.setQueryData(['exams'], list);
      for (const k of ['dashboard', 'tests', 'attempts', 'entitlements']) qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

/** Website dismissAnnouncementAction: hide an announcement for this student only. */
export function useDismissNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<NotificationsResponse>('/notifications/dismiss', { method: 'POST', body: { id } }),
    onSuccess: (list) => qc.setQueryData(['notifications'], list),
  });
}

/** Website startTrialAction: starts the per-exam free trial (all eligibility rules enforced server-side). */
export function useStartTrial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (examId: string | null) => apiFetch<StartTrialResponse>('/entitlements/trial', { method: 'POST', body: examId ? { examId } : {} }),
    onSuccess: () => Promise.all(['entitlements', 'dashboard', 'tests'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

export const usePaymentHistory = () => useQuery({ queryKey: ['payments'], queryFn: ({ signal }) => apiFetch<PaymentHistoryResponse>('/payments', { signal }) });
