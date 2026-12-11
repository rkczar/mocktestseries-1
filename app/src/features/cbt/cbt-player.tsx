/** Mobile CBT player (mirrors the web TestPlayer). All persistence/timing lives in the engine; this file is view + input only. */
import { useKeepAwake } from 'expo-keep-awake';
import { router, Stack, usePreventRemove, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { QuestionActions } from '@/features/study/question-actions';
import { useTheme } from '@/theme';

import { ExamHeader, SectionTabs, SyncBanner } from './components/exam-chrome';
import { Palette } from './components/palette';
import { QuestionView, type Lang } from './components/question-view';
import { StatusScreen, SubmitSheet } from './components/submit-sheet';
import { paletteCounts } from './engine';
import { useCbtEngine, useRemaining } from './use-cbt-engine';

const BLOCK_TEXT: Record<string, { title: string; body: string }> = {
  OTHER_DEVICE: { title: 'Test open on another device', body: 'This test is active on another device. Your unsaved answers on this phone are kept. Close it there, then try again here.' },
  RESET: { title: 'This test was reset', body: 'A question in this test was corrected, so this attempt was closed. Start the test again from the test list.' },
  UPGRADE_REQUIRED: { title: 'Update required', body: 'Please update the app to continue. Your answers on this phone are kept.' },
};

export function CbtPlayer({ attemptId }: { attemptId: string }) {
  useKeepAwake();
  const theme = useTheme();
  const { colors, spacing, radius, typography, layout } = theme;
  const { engine, snapshot: s } = useCbtEngine(attemptId);
  const { remaining, level, unconfirmed } = useRemaining(engine, s.loadStatus === 'READY');
  const { width } = useWindowDimensions();
  const tablet = width >= layout.tabletBreakpoint;
  const [lang, setLang] = useState<Lang>('en');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);

  const inExam = s.loadStatus === 'READY' && (s.phase === 'ACTIVE' || s.phase === 'SUBMITTING');
  usePreventRemove(inExam, ({ repeat }) => {
    Alert.alert('Leave the test?', 'Your answers are kept on this phone and the timer keeps running. You can resume from the home screen.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: repeat },
    ]);
  });

  const resultHref = `/results/${attemptId}` as Href;
  const goToResult = () => router.replace(resultHref);
  useEffect(() => {
    if (s.phase === 'SUBMITTED' && s.rejected.length === 0) router.replace(resultHref);
  }, [s.phase, s.rejected.length, resultHref]);

  const paper = s.paper;
  const screen = (child: ReactNode) => (
    <>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <StatusBar hidden />
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>{child}</SafeAreaView>
    </>
  );

  if (s.loadStatus === 'LOADING') {
    return screen(
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} accessibilityLabel="Loading test" />
      </View>,
    );
  }
  if (s.loadStatus === 'LOAD_FAILED' || !paper) {
    const offline = s.loadError === 'NETWORK';
    return screen(
      <StatusScreen
        title={offline ? 'No internet connection' : s.loadError === 'MAINTENANCE' ? 'Under maintenance' : 'Could not open this test'}
        body={offline ? 'Connect to the internet to download this test. Once it is downloaded you can keep answering offline.' : 'Please try again in a moment.'}
        action={{ label: 'Try again', onPress: () => void engine.open().then(() => engine.start()) }}
        secondary={{ label: 'Go back', onPress: () => router.back() }}
      />,
    );
  }
  const numberOf = (qid: string) => paper.questions.findIndex((q) => q.questionId === qid) + 1;
  if (s.phase === 'BLOCKED') {
    const t = BLOCK_TEXT[s.blockedCode ?? ''] ?? { title: 'This test is not available', body: 'The server closed this attempt on this device. Your unsaved answers on this phone are kept.' };
    return screen(
      <StatusScreen
        title={t.title}
        body={`${t.body}${s.pendingCount ? ` ${s.pendingCount} answer(s) not yet saved.` : ''}`}
        rejected={s.rejected}
        numberOf={numberOf}
        action={s.blockedCode === 'OTHER_DEVICE' ? { label: 'Use this device', onPress: () => void engine.open().then(() => engine.start()) } : undefined}
        secondary={{ label: 'Go home', onPress: () => router.replace('/' as Href) }}
      />,
    );
  }
  if (s.phase === 'SUBMITTING') {
    const timeUp = remaining === 0;
    return screen(
      <StatusScreen
        title={timeUp ? 'Time is up' : 'Submitting your test'}
        body={
          s.online
            ? `Submitting your answers${s.pendingCount ? ` (${s.pendingCount} still being saved)` : ''}…`
            : `You are offline. ${s.pendingCount} answer(s) are kept on this phone and your test will be submitted automatically when the connection is back. Keep the app open.`
        }
        rejected={s.rejected}
        numberOf={numberOf}
        action={s.online ? undefined : { label: 'Retry now', onPress: () => void engine.flushNow() }}
      />,
    );
  }
  if (s.phase === 'SUBMITTED') {
    return screen(
      s.rejected.length ? (
        <StatusScreen
          title="Test submitted"
          body="Your test was submitted. Some answer changes reached the server too late and were not counted."
          rejected={s.rejected}
          numberOf={numberOf}
          action={{ label: 'View result', onPress: goToResult }}
        />
      ) : (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} accessibilityLabel="Opening result" />
        </View>
      ),
    );
  }

  // ─── Active exam ───────────────────────────────────────────────────────────
  const questions = paper.questions;
  const index = Math.min(s.currentIndex, questions.length - 1);
  const q = questions[index];
  const practice = s.answerMode === 'PRACTICE';
  const answer = s.answers[q.questionId];
  const bilingual = questions.some((x) => x.hi);
  const sections: { name: string; first: number }[] = [];
  questions.forEach((x, i) => {
    if (x.section && !sections.some((sec) => sec.name === x.section)) sections.push({ name: x.section, first: i });
  });
  const counts = paletteCounts(questions, s.answers, s.visited);
  const go = (i: number) => {
    engine.goTo(Math.max(0, Math.min(questions.length - 1, i)));
    setPaletteOpen(false);
  };
  const locked = practice && !!s.committed[q.questionId];
  const palette = <Palette questions={questions} answers={s.answers} visited={s.visited} currentIndex={index} onSelect={go} />;

  return screen(
    <View style={{ flex: 1 }}>
      <ExamHeader
        title={paper.title}
        remaining={remaining}
        level={level}
        bilingual={bilingual}
        lang={lang}
        onLang={setLang}
        onPalette={tablet ? undefined : () => setPaletteOpen(true)}
        answered={counts.answered + counts['answered-marked']}
        total={questions.length}
        onSubmit={() => setSubmitOpen(true)}
      />
      <SyncBanner s={s} timeUnconfirmed={unconfirmed} />
      <SectionTabs sections={sections} active={q.section} onSelect={go} />
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: spacing.lg, maxWidth: layout.maxContentWidth, width: '100%', alignSelf: 'center' }}>
          <QuestionView
            key={q.questionId}
            question={q}
            number={index + 1}
            total={questions.length}
            saved={s.pendingCount === 0}
            answer={answer}
            lang={lang}
            practice={practice}
            committed={!!s.committed[q.questionId]}
            reveal={s.reveals[q.questionId] ?? null}
            disabled={false}
            onSelect={(label) => engine.setAnswer(q.questionId, { selected: label })}
            onToggleLabel={(labels) => engine.setAnswer(q.questionId, { labels })}
            actions={<QuestionActions questionId={q.questionId} attemptId={attemptId} saved={q.saved} difficulty={q.difficulty} />}
          />
        </ScrollView>
        {tablet ? <View style={{ width: 320, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>{palette}</View> : null}
      </View>
      <View
        style={[
          styles.bottom,
          // Stitch sticky-bar shadow on light themes; dark themes keep the hairline (elevation() is empty there).
          { borderTopWidth: theme.mode === 'dark' ? StyleSheet.hairlineWidth : 0, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.sm, gap: spacing.sm },
          theme.elevation(2),
        ]}>
        <BarButton label="Previous" variant="ghost" onPress={() => go(index - 1)} disabled={index === 0} />
        {!practice ? <BarButton label="Clear" variant="ghost" onPress={() => engine.clearResponse(q.questionId)} disabled={!!q.withdrawn || locked} /> : null}
        <BarButton
          label={answer?.marked ? 'Unmark' : 'Mark for review'}
          variant="secondary"
          onPress={() => engine.toggleMark(q.questionId)}
          disabled={!!q.withdrawn}
        />
        <BarButton label={index === questions.length - 1 ? 'Submit' : 'Next'} variant="primary" onPress={() => (index === questions.length - 1 ? setSubmitOpen(true) : go(index + 1))} />
      </View>

      <Modal visible={paletteOpen} animationType="slide" onRequestClose={() => setPaletteOpen(false)} presentationStyle="pageSheet">
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={[styles.sheetHead, { padding: spacing.lg }]}>
            <Text style={[typography.title2, { color: colors.text }]} accessibilityRole="header">
              Questions
            </Text>
            <Pressable accessibilityRole="button" onPress={() => setPaletteOpen(false)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.sm }}>
              <Text style={[typography.headline, { color: colors.primary }]}>Close</Text>
            </Pressable>
          </View>
          <View style={{ flex: 1 }}>{palette}</View>
          <View style={{ padding: spacing.lg, gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            {s.pendingCount > 0 ? (
              <Text style={[typography.footnote, { color: colors.warning, textAlign: 'center' }]} accessibilityLiveRegion="polite">
                {s.pendingCount} answer(s) syncing
              </Text>
            ) : null}
            <Button
              label="Submit test"
              size="lg"
              fullWidth
              onPress={() => {
                setPaletteOpen(false);
                setSubmitOpen(true);
              }}
            />
          </View>
        </SafeAreaView>
      </Modal>

      <SubmitSheet
        visible={submitOpen}
        counts={counts}
        pendingCount={s.pendingCount}
        online={s.online}
        onCancel={() => setSubmitOpen(false)}
        onConfirm={() => {
          setSubmitOpen(false);
          void engine.submit();
        }}
      />
    </View>,
  );
}

function BarButton({ label, onPress, disabled, variant }: { label: string; onPress: () => void; disabled?: boolean; variant: 'ghost' | 'secondary' | 'primary' }) {
  const { colors, radius, typography } = useTheme();
  const bg = { ghost: 'transparent', secondary: colors.primarySoft, primary: colors.primary }[variant];
  const fg = { ghost: colors.text, secondary: colors.onPrimarySoft, primary: colors.onPrimary }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.barBtn,
        {
          borderRadius: radius.md,
          backgroundColor: pressed && variant === 'ghost' ? colors.elevated : bg,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
      ]}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[typography.callout, { color: fg, fontWeight: variant === 'ghost' ? '500' : '600' }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bottom: { flexDirection: 'row' },
  barBtn: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
