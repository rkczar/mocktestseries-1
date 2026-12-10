import type { ResultResponse, ReviewQuestion } from '@mts/api-contracts';
import { fireEvent, screen } from '@testing-library/react-native';

import { renderWithProviders } from '@/__tests__/test-utils';
import Result from '@/app/results/[attemptId]';
import { apiFetch } from '@/lib/api';

import { ReviewQuestionCard } from '../review-question';
import { richHtmlToText } from '../rich-text';

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

// Real web/lib/rich-content KaTeX output (htmlAndMathml) for "\\frac{a}{b} < 2".
const KATEX = "<span class=\"katex\"><span class=\"katex-mathml\"><math xmlns=\"http://www.w3.org/1998/Math/MathML\"><semantics><mrow><mfrac><mi>a</mi><mi>b</mi></mfrac><mo>&lt;</mo><mn>2</mn></mrow><annotation encoding=\"application/x-tex\">\\frac{a}{b} &lt; 2</annotation></semantics></math></span><span class=\"katex-html\" aria-hidden=\"true\"><span class=\"base\"><span class=\"strut\" style=\"height:1.0404em;vertical-align:-0.345em;\"></span><span class=\"mord\"><span class=\"mopen nulldelimiter\"></span><span class=\"mfrac\"><span class=\"vlist-t vlist-t2\"><span class=\"vlist-r\"><span class=\"vlist\" style=\"height:0.6954em;\"><span style=\"top:-2.655em;\"><span class=\"pstrut\" style=\"height:3em;\"></span><span class=\"sizing reset-size6 size3 mtight\"><span class=\"mord mtight\"><span class=\"mord mathnormal mtight\">b</span></span></span></span><span style=\"top:-3.23em;\"><span class=\"pstrut\" style=\"height:3em;\"></span><span class=\"frac-line\" style=\"border-bottom-width:0.04em;\"></span></span><span style=\"top:-3.394em;\"><span class=\"pstrut\" style=\"height:3em;\"></span><span class=\"sizing reset-size6 size3 mtight\"><span class=\"mord mtight\"><span class=\"mord mathnormal mtight\">a</span></span></span></span></span><span class=\"vlist-s\">​</span></span><span class=\"vlist-r\"><span class=\"vlist\" style=\"height:0.345em;\"><span></span></span></span></span></span><span class=\"mclose nulldelimiter\"></span></span><span class=\"mspace\" style=\"margin-right:0.2778em;\"></span><span class=\"mrel\">&lt;</span><span class=\"mspace\" style=\"margin-right:0.2778em;\"></span></span><span class=\"base\"><span class=\"strut\" style=\"height:0.6444em;\"></span><span class=\"mord\">2</span></span></span></span>";

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

describe('richHtmlToText', () => {
  it('formula → TeX source once (visual copy dropped), entities decoded, text and line breaks kept', () => {
    expect(richHtmlToText(`If ${KATEX} &amp; c\nthen`)).toBe('If \\frac{a}{b} < 2 & c\nthen');
  });
  it('pipe table → rows of cells', () => {
    expect(richHtmlToText('<span class="rich-table-wrap"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></span>')).toBe('A | B\n1 | 2\n');
  });
});

const rq = (o: Partial<ReviewQuestion> = {}): ReviewQuestion => ({
  questionId: 'q1', index: 0, section: null, text: 'Plain EN', imageUrl: null,
  options: [{ label: 'A', text: 'optA', imageUrl: null }, { label: 'B', text: 'optB', imageUrl: null }],
  questionType: 'SINGLE_CORRECT', selected: 'A', marked: false, correctLabel: 'A', explanation: null, status: 'CORRECT', ...o,
});

describe('ReviewQuestionCard', () => {
  it('renders a RICH_V1 explanation (explanation text is null for rich)', async () => {
    await renderWithProviders(<ReviewQuestionCard q={rq({ explanationRich: { body: { format: 'RICH_V1', html: `Since ${KATEX}` }, assets: [] } })} attemptId="a1" askAi={false} />);
    expect(screen.getByText('Since \\frac{a}{b} < 2')).toBeTruthy();
  });
  it('renders Match-the-Following lists', async () => {
    const match = { listI: [{ key: 'P', body: { format: 'PLAIN' as const, text: 'Heart' }, assets: [] }], listII: [{ key: '1', body: { format: 'PLAIN' as const, text: 'Pump' }, assets: [] }] };
    await renderWithProviders(<ReviewQuestionCard q={rq({ questionType: 'MATCH_THE_FOLLOWING', match })} attemptId="a1" askAi={false} />);
    expect(screen.getByText('List I')).toBeTruthy();
    expect(screen.getByText('P.')).toBeTruthy();
    expect(screen.getByText('Heart')).toBeTruthy();
    expect(screen.getByText('Pump')).toBeTruthy();
  });
  it('Hindi: question and options in Hindi when chosen', async () => {
    await renderWithProviders(<ReviewQuestionCard q={rq({ hi: { text: 'हिंदी प्रश्न', options: { A: 'विकल्प क' } } })} attemptId="a1" askAi={false} lang="hi" />);
    expect(screen.getByText('हिंदी प्रश्न')).toBeTruthy();
    expect(screen.getByText('विकल्प क')).toBeTruthy();
    expect(screen.getByText('optB')).toBeTruthy();
  });
});

const result = (review: ResultResponse['review']): ResultResponse => ({
  attemptId: 'a1', title: 'Mock 1', locked: false, lockedUntil: null, review, score: 4, maxScore: 10, correct: 2, incorrect: 1, unattempted: 1,
  accuracyPercent: 66.7, timeTakenSeconds: 600, rank: null, subjects: [], weakTopics: [],
});

describe('Result CTAs', () => {
  it('PREMIUM_REQUIRED: Unlock Answer Review → /premium', async () => {
    mockParams = { attemptId: 'a1' };
    api.mockResolvedValue(result({ available: false, reason: 'PREMIUM_REQUIRED' }));
    await renderWithProviders(<Result />);
    await fireEvent.press(await screen.findByText('Unlock Answer Review'));
    expect(mockPush).toHaveBeenCalledWith('/premium');
    expect(screen.queryByText('Review answers')).toBeNull();
  });
  it('LOCKED_RESULT: review disabled with the publish note', async () => {
    mockParams = { attemptId: 'a1' };
    api.mockResolvedValue(result({ available: false, reason: 'LOCKED_RESULT' }));
    await renderWithProviders(<Result />);
    expect(await screen.findByText('Answer review will be available once results are published.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Review answers'));
    expect(mockPush).not.toHaveBeenCalled();
  });
  it('available + test known: Review answers and Practice again', async () => {
    mockParams = { attemptId: 'a1', testKind: 'MOCK', testId: 't1' };
    api.mockResolvedValue(result({ available: true, reason: null }));
    await renderWithProviders(<Result />);
    await fireEvent.press(await screen.findByText('Review answers'));
    expect(mockPush).toHaveBeenCalledWith('/results/a1/review');
    await fireEvent.press(screen.getByText('Practice again'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/test/[kind]/[id]', params: { kind: 'MOCK', id: 't1' } });
  });
});
