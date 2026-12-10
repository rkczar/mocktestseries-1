import { fireEvent, screen } from '@testing-library/react-native';

import { renderWithProviders } from '@/__tests__/test-utils';
import Notifications from '@/app/(tabs)/notifications';
import { openLink } from '@/features/app/deep-link';
import { apiFetch } from '@/lib/api';

jest.mock('@/features/app/deep-link', () => ({ openLink: jest.fn() }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const data = {
  unread: 1,
  notifications: [
    { id: 'n1', title: 'Result out', body: 'Your result is published.', createdAt: '2026-12-10T04:00:00.000Z', read: false, link: '/results/a1' },
    { id: 'n2', title: 'Hello', body: 'Welcome.', createdAt: '2026-12-09T04:00:00.000Z', read: true, link: null },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  api.mockImplementation(async (path: string) => (path === '/notifications' ? data : {}) as never);
});

test('unread count, unread label and tap marks read + opens the link', async () => {
  await renderWithProviders(<Notifications />);
  expect(await screen.findByText('1 unread')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/^Unread\. Result out\. Your result is published\./));
  expect(api).toHaveBeenCalledWith('/notifications/read', expect.objectContaining({ body: { ids: ['n1'] } }));
  expect(openLink).toHaveBeenCalledWith('/results/a1');
});

test('read item without link: no mark-read call, still a labelled button', async () => {
  await renderWithProviders(<Notifications />);
  await fireEvent.press(await screen.findByLabelText(/^Hello\. Welcome\./));
  expect(api).not.toHaveBeenCalledWith('/notifications/read', expect.anything());
  expect(openLink).toHaveBeenCalledWith(null);
});
