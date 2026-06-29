import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  DAY_KEYS,
  DAY_LABELS,
  DAY_SHORT_LABELS,
  createDefaultDayNames,
  createEmptyPlanDays,
  createEmptyIntervalPlans,
  createEmptyCardioPlans,
} from '../../workout/constants';
import { getWeekInfo, getPreviousWeekId } from '../../workout/date';
import {
  computeWeekExerciseSummaries,
  getWorkoutWeights,
  getWorkoutCompletions,
  normalizeExerciseName,
  renameExerciseLibraryItem,
  savePlan,
  saveWeightsForDay,
  subscribeToCompletions,
  subscribeToExerciseLibrary,
  subscribeToPlan,
  subscribeToSettings,
  subscribeToWeightsForDay,
  subscribeToWorkoutHistory,
  updateCompletion,
  updateSettings,
  upsertExerciseLibraryItem,
  upsertWorkoutHistory,
} from '../../workout/service';
import {
  prefetchWorkoutData,
  prefetchWorkoutRoutes,
  prefetchWorkoutSettings,
} from '../../workout/routes';
import {
  applyDeloadToValue,
  computeDeloadState,
  convertUnitValue,
  formatWeightValue,
  parseNumericWeight,
  reverseDeloadValue,
} from '../../workout/utils';
import { getStoredRememberMe, persistRememberMe } from '../../utils/remember-me';
import { applyPersistencePreference } from '../../utils/auth-persistence';
import '../../styles/style.css';

const ExerciseStatus = ({ status }) => {
  if (status === 'saving') {
    return <span className="workout-status workout-status--saving">Saving…</span>;
  }
  if (status === 'saved') {
    return <span className="workout-status workout-status--saved" aria-live="polite">Saved</span>;
  }
  if (status === 'error') {
    return <span className="workout-status workout-status--error">Retry needed</span>;
  }
  return null;
};

const clonePlan = (days = {}) => JSON.parse(JSON.stringify(days));
const cloneIntervals = (plans = {}) => JSON.parse(JSON.stringify(plans));
const cloneCardioPlans = (plans = {}) => JSON.parse(JSON.stringify(plans));

const parseDurationSeconds = (value) => {
  if (value === undefined || value === null) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  const raw = value.toString().trim();
  if (!raw) return 0;
  if (raw.includes(':')) {
    const parts = raw.split(':').map((part) => Number(part) || 0);
    let seconds = 0;
    let multiplier = 1;
    while (parts.length) {
      const segment = parts.pop();
      if (Number.isFinite(segment)) {
        seconds += segment * multiplier;
      }
      multiplier *= 60;
    }
    return Math.max(0, seconds);
  }
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber)) {
    return Math.max(0, Math.floor(asNumber));
  }
  return 0;
};

const formatSeconds = (value) => {
  const seconds = Math.max(0, Math.floor(value || 0));
  const mins = Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0');
  const secs = (seconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
};

const formatDurationLabel = (value) => {
  const total = Math.max(0, Number(value) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}h ${minutes.toString().padStart(2, '0')}m ${seconds.toString().padStart(2, '0')}s`;
  }
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
};

const getIntervalPlanTotalSeconds = (plan) => {
  if (!plan || !Array.isArray(plan.segments)) return 0;
  return plan.segments.reduce((total, segment) => {
    const durationSeconds = parseDurationSeconds(segment?.duration || '');
    const repeat = Math.max(1, Number(segment?.repeat) || 1);
    return total + durationSeconds * repeat;
  }, 0);
};

const hasIntervalPlanContent = (plan) =>
  Boolean(plan?.title) || (Array.isArray(plan?.segments) && plan.segments.length > 0);

const hasCardioPlanContent = (plan) =>
  Boolean(plan?.title || plan?.duration || plan?.notes);

const convertIntervalSegments = (segments = []) => {
  if (!Array.isArray(segments)) {
    return [];
  }
  return segments.map((segment) => {
    let totalSeconds = parseDurationSeconds(segment?.duration || '');
    if (!totalSeconds && (segment?.minutes || segment?.seconds)) {
      totalSeconds = parseDurationSeconds(`${segment?.minutes || 0}:${segment?.seconds || 0}`);
    }
    const minutes = segment?.minutes !== undefined
      ? segment.minutes.toString()
      : totalSeconds
        ? Math.floor(totalSeconds / 60).toString()
        : '';
    const seconds = segment?.seconds !== undefined
      ? segment.seconds.toString().padStart(2, '0')
      : totalSeconds
        ? (totalSeconds % 60).toString().padStart(2, '0')
        : '';
    const duration = totalSeconds ? formatSeconds(totalSeconds) : (segment?.duration ? segment.duration.toString() : '');
    return {
      label: (segment?.label || '').toString(),
      duration,
      minutes,
      seconds,
      repeat: segment?.repeat !== undefined ? segment.repeat.toString() : '1',
    };
  });
};

const convertIntervalPlans = (plans = {}) => {
  const clone = cloneIntervals(plans);
  Object.keys(clone).forEach((dayKey) => {
    const dayPlans = Array.isArray(clone[dayKey]) ? clone[dayKey] : [];
    clone[dayKey] = dayPlans.map((plan) => ({
      id: plan.id,
      title: plan.title || '',
      segments: convertIntervalSegments(plan.segments || []),
    }));
  });
  return clone;
};

const createIntervalPlanItem = () => ({
  id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `interval-${Date.now()}`,
  title: '',
  segments: [],
});

const createCardioPlanItem = () => ({
  id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `cardio-${Date.now()}`,
  title: '',
  duration: '',
  notes: '',
});

const createEmptyDayOrder = () => DAY_KEYS.reduce((acc, dayKey) => {
  acc[dayKey] = [];
  return acc;
}, {});

const normalizeDayOrder = (
  order = {},
  days = {},
  intervalPlans = {},
  cardioPlans = {},
  options = {},
) => {
  const normalized = {};
  const includeEmpty = Boolean(options.includeEmpty);
  DAY_KEYS.forEach((dayKey) => {
    const exercises = Array.isArray(days[dayKey]) ? days[dayKey] : [];
    const exerciseIds = exercises.map((exercise) => exercise?.id).filter(Boolean);
    const intervalList = Array.isArray(intervalPlans?.[dayKey]) ? intervalPlans[dayKey] : [];
    const cardioList = Array.isArray(cardioPlans?.[dayKey]) ? cardioPlans[dayKey] : [];
    const intervalIds = intervalList.map((item) => item?.id).filter(Boolean);
    const cardioIds = cardioList.map((item) => item?.id).filter(Boolean);
    const existing = Array.isArray(order[dayKey]) ? order[dayKey] : [];
    const items = [];
    const usedExercises = new Set();
    const usedIntervals = new Set();
    const usedCardio = new Set();

    existing.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      if (item.type === 'exercise' && item.id && exerciseIds.includes(item.id) && !usedExercises.has(item.id)) {
        items.push({ type: 'exercise', id: item.id });
        usedExercises.add(item.id);
        return;
      }
      if (item.type === 'interval') {
        const id = item.id || intervalIds[0];
        const plan = intervalList.find((entry) => entry?.id === id);
        const hasContent = plan ? hasIntervalPlanContent(plan) : false;
        if (id && intervalIds.includes(id) && !usedIntervals.has(id) && (includeEmpty || hasContent)) {
          items.push({ type: 'interval', id });
          usedIntervals.add(id);
        }
        return;
      }
      if (item.type === 'cardio') {
        const id = item.id || cardioIds[0];
        const plan = cardioList.find((entry) => entry?.id === id);
        const hasContent = plan ? hasCardioPlanContent(plan) : false;
        if (id && cardioIds.includes(id) && !usedCardio.has(id) && (includeEmpty || hasContent)) {
          items.push({ type: 'cardio', id });
          usedCardio.add(id);
        }
      }
    });

    exerciseIds.forEach((id) => {
      if (!usedExercises.has(id)) {
        items.push({ type: 'exercise', id });
        usedExercises.add(id);
      }
    });

    intervalList.forEach((plan) => {
      const id = plan?.id;
      if (!id || usedIntervals.has(id)) return;
      const hasContent = Boolean(plan?.title) || (plan?.segments || []).length > 0;
      if (includeEmpty || hasContent) {
        items.push({ type: 'interval', id });
        usedIntervals.add(id);
      }
    });
    cardioList.forEach((plan) => {
      const id = plan?.id;
      if (!id || usedCardio.has(id)) return;
      const hasContent = Boolean(plan?.title || plan?.duration || plan?.notes);
      if (includeEmpty || hasContent) {
        items.push({ type: 'cardio', id });
        usedCardio.add(id);
      }
    });

    normalized[dayKey] = items;
  });
  return normalized;
};

const defaultExercise = () => ({
  id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `ex-${Date.now()}`,
  name: 'New exercise',
  sets: 3,
  reps: '10',
});

const scheduleIdleWorkoutTask = (callback, timeout = 1500) => {
  if (typeof window === 'undefined') {
    return () => {};
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(callback, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(callback, timeout);
  return () => window.clearTimeout(id);
};

function WorkoutLoadingShell() {
  return (
    <main className="workout-page workout-loading-shell" aria-busy="true" aria-label="Loading workout">
      <div className="workout-loading-shell__hero" />
      <div className="workout-loading-shell__progress" />
      <div className="workout-loading-shell__card" />
      <div className="workout-loading-shell__card" />
    </main>
  );
}

function WorkoutHub() {
  const auth = getAuth();
  const navigate = useNavigate();
  const [authState, setAuthState] = useState({ user: null, loading: true });
  const [plan, setPlan] = useState({
    days: createEmptyPlanDays(),
    dayNames: createDefaultDayNames(),
    intervalPlans: createEmptyIntervalPlans(),
    cardioPlans: createEmptyCardioPlans(),
    dayOrder: createEmptyDayOrder(),
  });
  const [weights, setWeights] = useState({});
  const [settings, setSettings] = useState(null);
  const [planLoaded, setPlanLoaded] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [completionsLoaded, setCompletionsLoaded] = useState(false);
  const [loadedWeightDays, setLoadedWeightDays] = useState({});
  const [exerciseLibrary, setExerciseLibrary] = useState([]);
  const [workoutHistory, setWorkoutHistory] = useState([]);
  const [completions, setCompletions] = useState({ dayData: {} });
  const [weekInfo, setWeekInfo] = useState(() => getWeekInfo());
  const [selectedDay, setSelectedDay] = useState(() => getWeekInfo().dayKey);
  const [initialDayResolved, setInitialDayResolved] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(null);
  const [planError, setPlanError] = useState('');
  const [planSaving, setPlanSaving] = useState(false);
  const [weightStatuses, setWeightStatuses] = useState({});
  const weightTimers = useRef({});
  const weightsSnapshot = useRef({});
  const [timerState, setTimerState] = useState({
    dayKey: null,
    intervalId: null,
    segments: [],
    currentIndex: 0,
    remaining: 0,
    isRunning: false,
    title: '',
  });
  const [restTimer, setRestTimer] = useState({
    exerciseId: null,
    label: '',
    remaining: 0,
    duration: 0,
    isRunning: false,
  });
  const audioContextRef = useRef(null);
  const archiveStateRef = useRef({ weekId: null, running: false });
  const isEditingRef = useRef(isEditing);

  useEffect(() => {
    weightsSnapshot.current = weights;
  }, [weights]);

  useEffect(() => {
    isEditingRef.current = isEditing;
  }, [isEditing]);


  const unlockAudioContext = useCallback(() => {
    const AudioContextCtor = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AudioContextCtor) return null;
    if (!audioContextRef.current) {
      audioContextRef.current = new AudioContextCtor();
    }
    const ctx = audioContextRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }, []);

  const playIntervalChime = useCallback(() => {
    const ctx = unlockAudioContext();
    if (!ctx) return;
    const oscillator = ctx.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = 880;
    const gain = ctx.createGain();
    gain.gain.value = 0.2;
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    oscillator.start(now);
    oscillator.stop(now + 0.5);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([120, 80, 120]);
    }
  }, [unlockAudioContext]);

  useEffect(() => {
    if (!timerState.isRunning || !timerState.segments.length) {
      return undefined;
    }
    const id = setInterval(() => {
      setTimerState((prev) => {
        if (!prev.isRunning) return prev;
        if (prev.remaining > 1) {
          return { ...prev, remaining: prev.remaining - 1 };
        }
        playIntervalChime();
        const nextIndex = prev.currentIndex + 1;
        if (nextIndex >= prev.segments.length) {
          return { ...prev, isRunning: false, remaining: 0, currentIndex: prev.currentIndex };
        }
        return {
          ...prev,
          currentIndex: nextIndex,
          remaining: prev.segments[nextIndex].durationSeconds,
        };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerState.isRunning, timerState.segments.length, playIntervalChime]);

  useEffect(() => {
    if (!restTimer.isRunning || restTimer.remaining <= 0) {
      return undefined;
    }
    const id = setInterval(() => {
      setRestTimer((prev) => {
        if (!prev.isRunning) return prev;
        if (prev.remaining > 1) {
          return { ...prev, remaining: prev.remaining - 1 };
        }
        playIntervalChime();
        return { ...prev, remaining: 0, isRunning: false };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [restTimer.isRunning, restTimer.remaining, playIntervalChime]);

  useEffect(() => {
    setTimerState((prev) => ({ ...prev, isRunning: false }));
    setRestTimer((prev) => ({ ...prev, isRunning: false }));
  }, [selectedDay]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthState({ user, loading: false });
    });
    return () => unsub();
  }, [auth]);

  useEffect(() => {
    const interval = setInterval(() => {
      setWeekInfo(getWeekInfo());
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const user = authState.user;
    if (!user) {
      setPlan({
        days: createEmptyPlanDays(),
        dayNames: createDefaultDayNames(),
        intervalPlans: createEmptyIntervalPlans(),
        cardioPlans: createEmptyCardioPlans(),
        dayOrder: createEmptyDayOrder(),
      });
      setWeights({});
      setSettings(null);
      setPlanLoaded(false);
      setSettingsLoaded(false);
      setCompletionsLoaded(false);
      setLoadedWeightDays({});
      setExerciseLibrary([]);
      setWorkoutHistory([]);
      setCompletions({ dayData: {} });
      setIsEditing(false);
      return;
    }
    setPlanLoaded(false);
    setSettingsLoaded(false);
    const unsubPlan = subscribeToPlan(user.uid, (data) => {
      setPlan(data);
      setPlanLoaded(true);
      if (!isEditingRef.current) {
        setEditDraft(null);
      }
    });
    const unsubSettings = subscribeToSettings(user.uid, (data) => {
      setSettings(data);
      setSettingsLoaded(true);
    });
    return () => {
      unsubPlan();
      unsubSettings();
    };
  }, [authState.user]);

  useEffect(() => {
    const user = authState.user;
    if (!user || !selectedDay) return undefined;
    const unsub = subscribeToWeightsForDay(user.uid, selectedDay, (data) => {
      setWeights((current) => ({ ...current, [selectedDay]: data }));
      setLoadedWeightDays((current) => ({ ...current, [selectedDay]: true }));
    });
    return () => unsub();
  }, [authState.user, selectedDay]);

  useEffect(() => {
    const user = authState.user;
    if (!user || !isEditing) {
      setExerciseLibrary([]);
      return undefined;
    }
    const unsub = subscribeToExerciseLibrary(user.uid, (data) => {
      setExerciseLibrary(data);
    });
    return () => unsub();
  }, [authState.user, isEditing]);

  useEffect(() => {
    const user = authState.user;
    if (
      !user
      || !settings?.historyInsightsEnabled
      || !planLoaded
      || !completionsLoaded
      || !loadedWeightDays[selectedDay]
    ) {
      setWorkoutHistory([]);
      return undefined;
    }
    let unsub = () => {};
    let cancelled = false;
    const cancelIdleTask = scheduleIdleWorkoutTask(() => {
      if (cancelled) return;
      unsub = subscribeToWorkoutHistory(user.uid, 52, (data) => {
        setWorkoutHistory(data);
      });
    });
    return () => {
      cancelled = true;
      cancelIdleTask();
      unsub();
    };
  }, [
    authState.user,
    settings?.historyInsightsEnabled,
    planLoaded,
    completionsLoaded,
    loadedWeightDays,
    selectedDay,
  ]);

  useEffect(() => {
    const user = authState.user;
    if (!user || !weekInfo.weekId) {
      setCompletions({ dayData: {} });
      setCompletionsLoaded(false);
      return;
    }
    setCompletionsLoaded(false);
    const unsub = subscribeToCompletions(user.uid, weekInfo.weekId, (data) => {
      setCompletions(data);
      setCompletionsLoaded(true);
    });
    return () => unsub();
  }, [authState.user, weekInfo.weekId]);

  useEffect(() => {
    if (!settings || initialDayResolved) {
      return;
    }
    if (settings.defaultDayView === 'last' && settings.lastSelectedDay) {
      setSelectedDay(settings.lastSelectedDay);
    } else {
      setSelectedDay(weekInfo.dayKey);
    }
    setInitialDayResolved(true);
  }, [settings, initialDayResolved, weekInfo.dayKey]);

  useEffect(() => {
    if (!settings) return;
    if (settings.defaultDayView === 'today') {
      setSelectedDay(weekInfo.dayKey);
    }
  }, [settings?.defaultDayView, weekInfo.dayKey]);

  const exerciseLibraryMap = useMemo(
    () => exerciseLibrary.reduce((acc, exercise) => {
      acc[exercise.id] = exercise;
      return acc;
    }, {}),
    [exerciseLibrary],
  );

  useEffect(() => {
    if (
      !authState.user
      || !plan?.days
      || !weekInfo.weekId
      || !settings
      || !planLoaded
      || !settingsLoaded
      || !completionsLoaded
      || !loadedWeightDays[selectedDay]
    ) {
      return;
    }
    const previousWeekId = getPreviousWeekId(weekInfo.weekId);
    if (!previousWeekId) return;
    if (settings.lastArchivedWeekId === previousWeekId) return;
    if (archiveStateRef.current.running && archiveStateRef.current.weekId === previousWeekId) {
      return;
    }
    archiveStateRef.current = { weekId: previousWeekId, running: true };
    let cancelled = false;
    const runArchive = async () => {
      if (cancelled) return;
      try {
        const [previousCompletions, allWeights] = await Promise.all([
          getWorkoutCompletions(authState.user.uid, previousWeekId),
          getWorkoutWeights(authState.user.uid),
        ]);
        if (cancelled) return;
        const exerciseSummaries = computeWeekExerciseSummaries(
          plan.days,
          allWeights,
          exerciseLibraryMap,
          previousCompletions.dayData,
          { completedOnly: true },
        );
        if (cancelled) return;
        await upsertWorkoutHistory(authState.user.uid, previousWeekId, {
          unitSystem: settings.unitSystem || 'lbs',
          exerciseSummaries,
        });
        if (cancelled) return;
        await updateSettings(authState.user.uid, {
          lastArchivedWeekId: previousWeekId,
          lastArchivedAt: new Date().toISOString(),
        });
      } catch (error) {
        console.error('Failed to archive workout history', error);
      } finally {
        archiveStateRef.current = { weekId: previousWeekId, running: false };
      }
    };
    const cancelIdleTask = scheduleIdleWorkoutTask(runArchive, 2000);
    return () => {
      cancelled = true;
      cancelIdleTask();
      if (archiveStateRef.current.weekId === previousWeekId) {
        archiveStateRef.current = { weekId: previousWeekId, running: false };
      }
    };
  }, [
    authState.user,
    plan?.days,
    settings,
    weekInfo.weekId,
    exerciseLibraryMap,
    planLoaded,
    settingsLoaded,
    completionsLoaded,
    loadedWeightDays,
    selectedDay,
  ]);

  useEffect(() => {
    if (!authState.user || !planLoaded || !settingsLoaded || !completionsLoaded) {
      return undefined;
    }
    let cancelIdlePrefetch = () => {};
    const delayId = window.setTimeout(() => {
      cancelIdlePrefetch = scheduleIdleWorkoutTask(prefetchWorkoutRoutes, 3000);
    }, 6000);
    return () => {
      window.clearTimeout(delayId);
      cancelIdlePrefetch();
    };
  }, [authState.user, planLoaded, settingsLoaded, completionsLoaded]);

  const handleSelectDay = (dayKey) => {
    setSelectedDay(dayKey);
    if (authState.user) {
      updateSettings(authState.user.uid, { lastSelectedDay: dayKey }).catch(() => {});
    }
  };

  const handleSelectRelativeDay = (offset) => {
    const currentIndex = DAY_KEYS.indexOf(selectedDay);
    const safeIndex = currentIndex >= 0 ? currentIndex : DAY_KEYS.indexOf(weekInfo.dayKey);
    const nextIndex = (safeIndex + offset + DAY_KEYS.length) % DAY_KEYS.length;
    handleSelectDay(DAY_KEYS[nextIndex]);
  };

  const handleStartEditing = () => {
    setPlanError('');
    setPlanSaving(false);
    setEditDraft({
      days: clonePlan(plan.days),
      dayNames: { ...plan.dayNames },
      intervalPlans: convertIntervalPlans(plan.intervalPlans),
      cardioPlans: cloneCardioPlans(plan.cardioPlans),
      dayOrder: normalizeDayOrder(plan.dayOrder, plan.days, plan.intervalPlans, plan.cardioPlans, { includeEmpty: true }),
    });
    setIsEditing(true);
  };

  const handleCancelEditing = () => {
    setEditDraft(null);
    setIsEditing(false);
  };

  const handlePlanChange = (dayKey, exerciseIndex, field, value) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const nextDays = clonePlan(prev.days);
      const dayExercises = Array.isArray(nextDays[dayKey]) ? [...nextDays[dayKey]] : [];
      const target = { ...dayExercises[exerciseIndex], [field]: value };
      dayExercises[exerciseIndex] = target;
      nextDays[dayKey] = dayExercises;
      return { ...prev, days: nextDays };
    });
  };

  const handleExerciseSelect = async (dayKey, exerciseIndex, libraryExercise) => {
    if (!libraryExercise) return;
    let selected = libraryExercise;
    if (!selected.id && authState.user) {
      selected = await upsertExerciseLibraryItem(authState.user.uid, selected.name);
    }
    if (!selected?.id) return;
    setEditDraft((prev) => {
      if (!prev) return prev;
      const nextDays = clonePlan(prev.days);
      const dayExercises = Array.isArray(nextDays[dayKey]) ? [...nextDays[dayKey]] : [];
      dayExercises[exerciseIndex] = {
        ...dayExercises[exerciseIndex],
        exerciseId: selected.id,
        name: selected.name,
      };
      nextDays[dayKey] = dayExercises;
      return { ...prev, days: nextDays };
    });
  };

  const handleExerciseRename = async (dayKey, exerciseIndex, libraryExercise, nextName) => {
    if (!authState.user || !libraryExercise?.id) return;
    const updated = await renameExerciseLibraryItem(authState.user.uid, libraryExercise.id, nextName);
    if (!updated?.id) return;
    setEditDraft((prev) => {
      if (!prev) return prev;
      const nextDays = clonePlan(prev.days);
      const dayExercises = Array.isArray(nextDays[dayKey]) ? [...nextDays[dayKey]] : [];
      dayExercises[exerciseIndex] = {
        ...dayExercises[exerciseIndex],
        exerciseId: updated.id,
        name: updated.name,
      };
      nextDays[dayKey] = dayExercises;
      return { ...prev, days: nextDays };
    });
  };

  const handleAddExercise = (dayKey) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const nextDays = clonePlan(prev.days);
      const dayExercises = Array.isArray(nextDays[dayKey]) ? [...nextDays[dayKey]] : [];
      const newExercise = defaultExercise();
      dayExercises.push(newExercise);
      nextDays[dayKey] = dayExercises;
      const nextOrder = normalizeDayOrder(prev.dayOrder, nextDays, prev.intervalPlans, prev.cardioPlans, { includeEmpty: true });
      const dayOrder = Array.isArray(nextOrder[dayKey]) ? [...nextOrder[dayKey]] : [];
      const lastExerciseOffset = [...dayOrder].reverse().findIndex((item) => item.type === 'exercise');
      if (lastExerciseOffset === -1) {
        dayOrder.unshift({ type: 'exercise', id: newExercise.id });
      } else {
        const insertAt = dayOrder.length - lastExerciseOffset;
        dayOrder.splice(insertAt, 0, { type: 'exercise', id: newExercise.id });
      }
      nextOrder[dayKey] = dayOrder;
      return { ...prev, days: nextDays, dayOrder: nextOrder };
    });
  };

  const appendExercisesToDay = (dayKey, exercisesToAdd) => {
    setEditDraft((prev) => {
      if (!prev || !exercisesToAdd.length) return prev;
      const nextDays = clonePlan(prev.days);
      const dayExercises = Array.isArray(nextDays[dayKey]) ? [...nextDays[dayKey]] : [];
      dayExercises.push(...exercisesToAdd);
      nextDays[dayKey] = dayExercises;
      const nextOrder = normalizeDayOrder(prev.dayOrder, nextDays, prev.intervalPlans, prev.cardioPlans, { includeEmpty: true });
      const dayOrder = Array.isArray(nextOrder[dayKey]) ? [...nextOrder[dayKey]] : [];
      exercisesToAdd.forEach((exercise) => {
        if (!dayOrder.some((item) => item.type === 'exercise' && item.id === exercise.id)) {
          dayOrder.push({ type: 'exercise', id: exercise.id });
        }
      });
      nextOrder[dayKey] = dayOrder;
      return { ...prev, days: nextDays, dayOrder: nextOrder };
    });
  };

  const handleCopyDay = (sourceDayKey, targetDayKey) => {
    if (!sourceDayKey || sourceDayKey === targetDayKey) return;
    const source = editDraft?.days?.[sourceDayKey] || [];
    appendExercisesToDay(targetDayKey, source.map((exercise) => ({
      ...exercise,
      id: defaultExercise().id,
      exerciseId: exercise.exerciseId || '',
    })));
  };

  const handleAddIntervalItem = (dayKey) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneIntervals(prev.intervalPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      const newPlan = createIntervalPlanItem();
      dayPlans.push(newPlan);
      plans[dayKey] = dayPlans;
      const nextOrder = normalizeDayOrder(prev.dayOrder, prev.days, plans, prev.cardioPlans, { includeEmpty: true });
      const dayOrder = Array.isArray(nextOrder[dayKey]) ? [...nextOrder[dayKey]] : [];
      dayOrder.push({ type: 'interval', id: newPlan.id });
      nextOrder[dayKey] = dayOrder;
      return { ...prev, intervalPlans: plans, dayOrder: nextOrder };
    });
  };

  const handleAddCardioItem = (dayKey) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneCardioPlans(prev.cardioPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      const newPlan = createCardioPlanItem();
      dayPlans.push(newPlan);
      plans[dayKey] = dayPlans;
      const nextOrder = normalizeDayOrder(prev.dayOrder, prev.days, prev.intervalPlans, plans, { includeEmpty: true });
      const dayOrder = Array.isArray(nextOrder[dayKey]) ? [...nextOrder[dayKey]] : [];
      dayOrder.push({ type: 'cardio', id: newPlan.id });
      nextOrder[dayKey] = dayOrder;
      return { ...prev, cardioPlans: plans, dayOrder: nextOrder };
    });
  };

  const handleRemoveIntervalItem = (dayKey, intervalId) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneIntervals(prev.intervalPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.filter((plan) => plan.id !== intervalId);
      const nextOrder = normalizeDayOrder(prev.dayOrder, prev.days, plans, prev.cardioPlans, { includeEmpty: true });
      nextOrder[dayKey] = (nextOrder[dayKey] || []).filter(
        (item) => item.type !== 'interval' || item.id !== intervalId,
      );
      return { ...prev, intervalPlans: plans, dayOrder: nextOrder };
    });
  };

  const handleRemoveCardioItem = (dayKey, cardioId) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneCardioPlans(prev.cardioPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.filter((plan) => plan.id !== cardioId);
      const nextOrder = normalizeDayOrder(prev.dayOrder, prev.days, prev.intervalPlans, plans, { includeEmpty: true });
      nextOrder[dayKey] = (nextOrder[dayKey] || []).filter(
        (item) => item.type !== 'cardio' || item.id !== cardioId,
      );
      return { ...prev, cardioPlans: plans, dayOrder: nextOrder };
    });
  };

  const handleRemoveExercise = (dayKey, index) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const nextDays = clonePlan(prev.days);
      const dayExercises = Array.isArray(nextDays[dayKey]) ? [...nextDays[dayKey]] : [];
      const removed = dayExercises[index];
      dayExercises.splice(index, 1);
      nextDays[dayKey] = dayExercises;
      const nextOrder = normalizeDayOrder(prev.dayOrder, nextDays, prev.intervalPlans, prev.cardioPlans, { includeEmpty: true });
      if (removed?.id) {
        nextOrder[dayKey] = (nextOrder[dayKey] || []).filter(
          (item) => item.type !== 'exercise' || item.id !== removed.id,
        );
      }
      return { ...prev, days: nextDays, dayOrder: nextOrder };
    });
  };

  const handleReorderItem = (dayKey, index, direction) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const nextOrder = normalizeDayOrder(prev.dayOrder, prev.days, prev.intervalPlans, prev.cardioPlans, { includeEmpty: true });
      const dayOrder = Array.isArray(nextOrder[dayKey]) ? [...nextOrder[dayKey]] : [];
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= dayOrder.length) {
        return prev;
      }
      const temp = dayOrder[index];
      dayOrder[index] = dayOrder[targetIndex];
      dayOrder[targetIndex] = temp;
      nextOrder[dayKey] = dayOrder;
      return { ...prev, dayOrder: nextOrder };
    });
  };

  const handleDayNameChange = (dayKey, value) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        dayNames: {
          ...prev.dayNames,
          [dayKey]: value,
        },
      };
    });
  };

  const handleIntervalTitleChange = (dayKey, intervalId, value) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneIntervals(prev.intervalPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.map((plan) =>
        plan.id === intervalId ? { ...plan, title: value } : plan,
      );
      return { ...prev, intervalPlans: plans };
    });
  };

  const handleIntervalSegmentChange = (dayKey, intervalId, index, field, value) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneIntervals(prev.intervalPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.map((plan) => {
        if (plan.id !== intervalId) return plan;
        const segments = Array.isArray(plan.segments) ? [...plan.segments] : [];
        segments[index] = { ...segments[index], [field]: value };
        if (field === 'duration') {
          const seconds = parseDurationSeconds(value);
          segments[index].minutes = Math.floor(seconds / 60).toString();
          segments[index].seconds = (seconds % 60).toString().padStart(2, '0');
        }
        if (field === 'minutes' || field === 'seconds') {
          const minutes = Number(segments[index].minutes) || 0;
          const seconds = Number(segments[index].seconds) || 0;
          const total = Math.max(0, minutes * 60 + seconds);
          segments[index].duration = formatSeconds(total);
          segments[index].minutes = Math.floor(total / 60).toString();
          segments[index].seconds = (total % 60).toString().padStart(2, '0');
        }
        if (field === 'repeat') {
          const repeatValue = Math.max(1, Number(value) || 1);
          segments[index].repeat = repeatValue.toString();
        }
        return { ...plan, segments };
      });
      return { ...prev, intervalPlans: plans };
    });
  };

  const handleAddIntervalSegment = (dayKey, intervalId) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneIntervals(prev.intervalPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.map((plan) => {
        if (plan.id !== intervalId) return plan;
        const segments = Array.isArray(plan.segments) ? [...plan.segments] : [];
        segments.push({ label: '', duration: '', repeat: '1' });
        return { ...plan, segments };
      });
      return { ...prev, intervalPlans: plans };
    });
  };

  const handleRemoveIntervalSegment = (dayKey, intervalId, index) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneIntervals(prev.intervalPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.map((plan) => {
        if (plan.id !== intervalId) return plan;
        const segments = Array.isArray(plan.segments) ? [...plan.segments] : [];
        segments.splice(index, 1);
        return { ...plan, segments };
      });
      return { ...prev, intervalPlans: plans };
    });
  };

  const handleCardioChange = (dayKey, cardioId, field, value) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const plans = cloneCardioPlans(prev.cardioPlans || {});
      const dayPlans = Array.isArray(plans[dayKey]) ? [...plans[dayKey]] : [];
      plans[dayKey] = dayPlans.map((plan) =>
        plan.id === cardioId ? { ...plan, [field]: value } : plan,
      );
      return { ...prev, cardioPlans: plans };
    });
  };

  const startIntervalTimer = (dayKey, intervalId) => {
    unlockAudioContext();
    const intervalPlan = (plan.intervalPlans?.[dayKey] || []).find((item) => item.id === intervalId);
    if (!intervalPlan) return;
    const segments = (intervalPlan.segments || [])
      .flatMap((segment) => {
        const repeat = Math.max(1, Number(segment.repeat) || 1);
        const durationSeconds = parseDurationSeconds(segment.duration);
        if (!durationSeconds) return [];
        return Array.from({ length: repeat }, () => ({
          label: segment.label || '',
          durationSeconds,
        }));
      })
      .filter((segment) => segment.durationSeconds > 0);
    if (!segments.length) {
      return;
    }
    setTimerState({
      dayKey,
      intervalId,
      segments,
      currentIndex: 0,
      remaining: segments[0].durationSeconds,
      isRunning: true,
      title: intervalPlan.title || 'Interval Timer',
    });
  };

  const pauseIntervalTimer = () => {
    setTimerState((prev) => ({ ...prev, isRunning: false }));
  };

  const resumeIntervalTimer = () => {
    if (!timerState.segments.length) return;
    unlockAudioContext();
    setTimerState((prev) => ({ ...prev, isRunning: true }));
  };

  const resetIntervalTimer = () => {
    setTimerState((prev) => ({
      ...prev,
      isRunning: false,
      remaining: 0,
      currentIndex: 0,
      dayKey: null,
      intervalId: null,
      segments: [],
    }));
  };

  const skipIntervalSegment = () => {
    setTimerState((prev) => {
      if (!prev.segments.length) return prev;
      const nextIndex = prev.currentIndex + 1;
      if (nextIndex >= prev.segments.length) {
        return { ...prev, isRunning: false, currentIndex: prev.segments.length - 1, remaining: 0 };
      }
      return {
        ...prev,
        currentIndex: nextIndex,
        remaining: prev.segments[nextIndex].durationSeconds,
      };
    });
  };

  const restartOrRewindInterval = () => {
    setTimerState((prev) => {
      if (!prev.segments.length) return prev;
      const currentSegment = prev.segments[prev.currentIndex];
      if (!currentSegment) return prev;
      const elapsed = currentSegment.durationSeconds - prev.remaining;
      if (elapsed > 2) {
        return {
          ...prev,
          remaining: currentSegment.durationSeconds,
        };
      }
      if (prev.currentIndex === 0) {
        return { ...prev, remaining: currentSegment.durationSeconds };
      }
      const previousIndex = prev.currentIndex - 1;
      return {
        ...prev,
        currentIndex: previousIndex,
        remaining: prev.segments[previousIndex].durationSeconds,
      };
    });
  };

  const validatePlan = (days) => {
    const errors = [];
    DAY_KEYS.forEach((dayKey) => {
      (days[dayKey] || []).forEach((exercise, idx) => {
        if (!exercise.name?.trim()) {
          errors.push(`${DAY_LABELS[dayKey]} exercise ${idx + 1} needs a name.`);
        }
        if (!Number.isInteger(Number(exercise.sets)) || Number(exercise.sets) <= 0) {
          errors.push(`${exercise.name || 'Exercise'} must have sets > 0.`);
        }
        if (!exercise.reps || !exercise.reps.toString().trim()) {
          errors.push(`${exercise.name || 'Exercise'} needs a reps description.`);
        }
      });
    });
    return errors;
  };

  const handleSavePlan = async () => {
    if (!authState.user || !editDraft) return;
    const validationErrors = validatePlan(editDraft.days || {});
    if (validationErrors.length) {
      setPlanError(validationErrors.join(' '));
      return;
    }
    setPlanSaving(true);
    setPlanError('');
    try {
      const sanitizedDays = {};
      const sanitizedDayNames = {};
      const sanitizedIntervals = {};
      const sanitizedCardio = {};
      DAY_KEYS.forEach((dayKey) => {
        sanitizedDays[dayKey] = (editDraft.days?.[dayKey] || []).map((exercise) => ({
          id: exercise.id || defaultExercise().id,
          exerciseId: exercise.exerciseId || '',
          name: exercise.name.trim(),
          sets: Number(exercise.sets),
          reps: (exercise.reps ?? '').toString().trim(),
          superset: Boolean(exercise.superset),
        }));
        const rawName = (editDraft.dayNames?.[dayKey] || '').trim();
        sanitizedDayNames[dayKey] = rawName || DAY_LABELS[dayKey];
        const intervalPlans = Array.isArray(editDraft.intervalPlans?.[dayKey])
          ? editDraft.intervalPlans[dayKey]
          : [];
        sanitizedIntervals[dayKey] = intervalPlans.map((plan, index) => ({
          id: plan.id || `interval-${dayKey}-${index + 1}`,
          title: (plan.title || '').trim(),
          segments: Array.isArray(plan.segments)
            ? plan.segments
                .map((segment) => ({
                  label: (segment?.label || '').trim(),
                  duration: (() => {
                    if (segment?.duration) return segment.duration.toString().trim();
                    const totalSeconds = parseDurationSeconds(`${segment?.minutes || 0}:${segment?.seconds || 0}`);
                    if (totalSeconds) {
                      return formatSeconds(totalSeconds);
                    }
                    return '';
                  })(),
                  minutes: segment?.minutes || '',
                  seconds: segment?.seconds || '',
                  repeat: segment?.repeat || '1',
                }))
                .filter((segment) => segment.label || segment.duration)
            : [],
        }));
        const cardioPlans = Array.isArray(editDraft.cardioPlans?.[dayKey])
          ? editDraft.cardioPlans[dayKey]
          : [];
        sanitizedCardio[dayKey] = cardioPlans.map((plan, index) => ({
          id: plan.id || `cardio-${dayKey}-${index + 1}`,
          title: (plan.title || '').trim(),
          duration: (plan.duration || '').trim(),
          notes: (plan.notes || '').trim(),
        }));
      });
      const exerciseCache = new Map(exerciseLibrary.map((exercise) => [
        exercise.normalizedName || normalizeExerciseName(exercise.name),
        exercise,
      ]));
      for (const dayKey of DAY_KEYS) {
        for (const exercise of sanitizedDays[dayKey]) {
          if (exercise.exerciseId) continue;
          const cacheKey = normalizeExerciseName(exercise.name);
          const cached = exerciseCache.get(cacheKey);
          if (cached?.id) {
            exercise.exerciseId = cached.id;
            exercise.name = cached.name;
            continue;
          }
          const created = await upsertExerciseLibraryItem(authState.user.uid, exercise.name);
          if (created?.id) {
            exercise.exerciseId = created.id;
            exercise.name = created.name;
            exerciseCache.set(created.normalizedName || cacheKey, created);
          }
        }
      }
      await savePlan(authState.user.uid, {
        days: sanitizedDays,
        dayNames: sanitizedDayNames,
        intervalPlans: sanitizedIntervals,
        cardioPlans: sanitizedCardio,
        dayOrder: editDraft.dayOrder,
      });
      setIsEditing(false);
      setEditDraft(null);
    } catch (error) {
      setPlanError(error.message);
    } finally {
      setPlanSaving(false);
    }
  };

  const queueWeightSave = (dayKey, exerciseId) => {
    if (!authState.user) return;
    setWeightStatuses((prev) => ({ ...prev, [exerciseId]: 'saving' }));
    const timerKey = `${dayKey}-${exerciseId}`;
    if (weightTimers.current[timerKey]) {
      clearTimeout(weightTimers.current[timerKey]);
    }
    weightTimers.current[timerKey] = setTimeout(async () => {
      try {
        const dayPayload = weightsSnapshot.current[dayKey];
        const exercises = dayPayload?.exercises || {};
        await saveWeightsForDay(authState.user.uid, dayKey, exercises);
        setWeightStatuses((prev) => ({ ...prev, [exerciseId]: 'saved' }));
      } catch (error) {
        console.error('Failed to save weights', error);
        setWeightStatuses((prev) => ({ ...prev, [exerciseId]: 'error' }));
      }
    }, 600);
  };

  useEffect(() => {
    return () => {
      Object.values(weightTimers.current).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  const handleWeightChange = (exerciseId, setIndex, rawValue, options = {}) => {
    const value = typeof rawValue === 'string' ? rawValue : (rawValue ?? '').toString();
    const trimmed = value.trim();
    let storedValue = trimmed;
    if (trimmed === '') {
      storedValue = '';
    } else {
      const numericValue = parseNumericWeight(trimmed);
      if (numericValue !== null) {
        let baseValue = numericValue;
        if (options.isDeloadedInput && isDeloadWeek) {
          const reversed = reverseDeloadValue(numericValue, deloadState.deloadPercent);
          if (Number.isFinite(reversed)) {
            baseValue = reversed;
          }
        }
        const formatted = formatWeightValue(baseValue);
        storedValue = formatted || '';
      } else {
        storedValue = trimmed;
      }
    }
    setWeights((prev) => {
      const next = { ...prev };
      const dayData = next[selectedDay] ? { ...next[selectedDay] } : {};
      const exercisesMap = dayData.exercises ? { ...dayData.exercises } : {};
      const exerciseData = exercisesMap[exerciseId]
        ? { ...exercisesMap[exerciseId] }
        : { setWeights: [] };
      if (
        options.libraryExerciseId
        && exerciseData.exerciseId
        && exerciseData.exerciseId !== options.libraryExerciseId
      ) {
        exerciseData.setWeights = [];
      }
      const setWeightsArray = Array.isArray(exerciseData.setWeights)
        ? [...exerciseData.setWeights]
        : [];
      setWeightsArray[setIndex] = storedValue;
      exerciseData.exerciseId = options.libraryExerciseId || exerciseData.exerciseId || '';
      exerciseData.setWeights = setWeightsArray;
      exerciseData.updatedAt = new Date().toISOString();
      exercisesMap[exerciseId] = exerciseData;
      dayData.exercises = exercisesMap;
      dayData.dayKey = selectedDay;
      next[selectedDay] = dayData;
      return next;
    });
    queueWeightSave(selectedDay, exerciseId);
  };

  const handleToggleExerciseComplete = async (exerciseId, totalSets, nextValue) => {
    if (!authState.user) return;
    const completedSets = Array.from({ length: totalSets }, () => nextValue);
    try {
      await updateCompletion(authState.user.uid, weekInfo.weekId, selectedDay, exerciseId, {
        completed: nextValue,
        completedSets,
      });
    } catch (error) {
      console.error('Failed to update completion', error);
    }
  };

  const startRestTimerForExercise = (exercise) => {
    if (!settings?.restTimerEnabled) return;
    const duration = Math.min(600, Math.max(15, Number(settings.restTimerSeconds) || 90));
    setRestTimer({
      exerciseId: exercise.id,
      label: exercise.name,
      remaining: duration,
      duration,
      isRunning: true,
    });
  };

  const pauseRestTimer = () => {
    setRestTimer((prev) => ({ ...prev, isRunning: false }));
  };

  const resumeRestTimer = () => {
    setRestTimer((prev) => prev.remaining > 0 ? { ...prev, isRunning: true } : prev);
  };

  const resetRestTimer = () => {
    setRestTimer({
      exerciseId: null,
      label: '',
      remaining: 0,
      duration: 0,
      isRunning: false,
    });
  };

  const handleToggleSetComplete = async (exercise, setIndex, nextValue) => {
    if (!authState.user) return;
    const totalSets = Number(exercise.sets) || 0;
    const currentSets = Array.from({ length: totalSets }, (_, index) =>
      Boolean(dayCompletion[exercise.id]?.completedSets?.[index])
    );
    currentSets[setIndex] = nextValue;
    const completed = totalSets > 0 && currentSets.every(Boolean);
    try {
      await updateCompletion(authState.user.uid, weekInfo.weekId, selectedDay, exercise.id, {
        completed,
        completedSets: currentSets,
      });
      if (nextValue) {
        startRestTimerForExercise(exercise);
      }
    } catch (error) {
      console.error('Failed to update set completion', error);
    }
  };

  const handleToggleIntervalComplete = async (dayKey, intervalId) => {
    if (!authState.user) return;
    try {
      const existing = completions.dayData?.[dayKey]?.intervalPlans?.[intervalId];
      const legacy = completions.dayData?.[dayKey]?.intervalPlan;
      const nextValue = !(existing?.completed || (legacy?.completed && !existing));
      await updateCompletion(authState.user.uid, weekInfo.weekId, dayKey, { type: 'interval', id: intervalId }, {
        completed: nextValue,
      });
    } catch (error) {
      console.error('Failed to update interval completion', error);
    }
  };

  const handleToggleCardioComplete = async (dayKey, cardioId) => {
    if (!authState.user) return;
    try {
      const existing = completions.dayData?.[dayKey]?.cardioPlans?.[cardioId];
      const legacy = completions.dayData?.[dayKey]?.cardioPlan;
      const nextValue = !(existing?.completed || (legacy?.completed && !existing));
      await updateCompletion(authState.user.uid, weekInfo.weekId, dayKey, { type: 'cardio', id: cardioId }, {
        completed: nextValue,
      });
    } catch (error) {
      console.error('Failed to update cardio completion', error);
    }
  };

  const dayExercises = useMemo(() => plan.days?.[selectedDay] || [], [plan, selectedDay]);
  const dayOrder = useMemo(
    () => normalizeDayOrder(plan.dayOrder, plan.days, plan.intervalPlans, plan.cardioPlans)[selectedDay] || [],
    [plan.dayOrder, plan.days, plan.intervalPlans, plan.cardioPlans, selectedDay]
  );
  const dayWeights = weights[selectedDay]?.exercises || {};
  const dayCompletion = completions.dayData?.[selectedDay]?.exercises || {};
  const intervalCompletionMap = completions.dayData?.[selectedDay]?.intervalPlans || {};
  const cardioCompletionMap = completions.dayData?.[selectedDay]?.cardioPlans || {};
  const legacyIntervalCompletion = completions.dayData?.[selectedDay]?.intervalPlan || null;
  const legacyCardioCompletion = completions.dayData?.[selectedDay]?.cardioPlan || null;
  const deloadState = useMemo(
    () => computeDeloadState(settings, weekInfo.weekId),
    [settings, weekInfo.weekId]
  );
  const isDeloadWeek = deloadState.isDeloadWeek;
  const dayIntervalPlans = useMemo(
    () => Array.isArray(plan.intervalPlans?.[selectedDay]) ? plan.intervalPlans[selectedDay] : [],
    [plan.intervalPlans, selectedDay],
  );
  const dayCardioPlans = useMemo(
    () => Array.isArray(plan.cardioPlans?.[selectedDay]) ? plan.cardioPlans[selectedDay] : [],
    [plan.cardioPlans, selectedDay],
  );
  const hasIntervalContent = useMemo(
    () => dayIntervalPlans.some((planItem) => hasIntervalPlanContent(planItem)),
    [dayIntervalPlans],
  );
  const hasCardioContent = useMemo(
    () => dayCardioPlans.some((planItem) => hasCardioPlanContent(planItem)),
    [dayCardioPlans],
  );

  const progress = useMemo(() => {
    const intervalPlansWithContent = dayIntervalPlans.filter((planItem) => hasIntervalPlanContent(planItem));
    const cardioPlansWithContent = dayCardioPlans.filter((planItem) => hasCardioPlanContent(planItem));
    const totals = dayExercises.reduce(
      (acc, exercise) => {
        acc.totalExercises += 1;
        if (dayCompletion[exercise.id]?.completed) {
          acc.completedExercises += 1;
        }
        return acc;
      },
      { completedExercises: 0, totalExercises: 0 }
    );
    intervalPlansWithContent.forEach((planItem, index) => {
      totals.totalExercises += 1;
      const completion = intervalCompletionMap[planItem.id]
        || (legacyIntervalCompletion && intervalPlansWithContent.length === 1 ? legacyIntervalCompletion : null);
      if (completion?.completed) {
        totals.completedExercises += 1;
      }
    });
    cardioPlansWithContent.forEach((planItem, index) => {
      totals.totalExercises += 1;
      const completion = cardioCompletionMap[planItem.id]
        || (legacyCardioCompletion && cardioPlansWithContent.length === 1 ? legacyCardioCompletion : null);
      if (completion?.completed) {
        totals.completedExercises += 1;
      }
    });
    const pct = totals.totalExercises === 0
      ? 0
      : Math.round((totals.completedExercises / totals.totalExercises) * 100);
    return { ...totals, pct };
  }, [
    dayExercises,
    dayCompletion,
    dayIntervalPlans,
    dayCardioPlans,
    intervalCompletionMap,
    cardioCompletionMap,
    legacyIntervalCompletion,
    legacyCardioCompletion,
  ]);

  const exerciseInsights = useMemo(() => {
    if (!settings?.historyInsightsEnabled) return {};
    const targetUnit = settings?.unitSystem || 'lbs';
    const insights = {};
    workoutHistory.forEach((doc) => {
      Object.entries(doc.exerciseSummaries || {}).forEach(([summaryId, summary]) => {
        if (summary?.value === undefined || summary.value === null) return;
        const exerciseId = summary.exerciseId || summaryId;
        const converted = convertUnitValue(Number(summary.value), doc.unitSystem || 'lbs', targetUnit);
        if (!Number.isFinite(converted)) return;
        if (!insights[exerciseId] || converted > insights[exerciseId].best) {
          insights[exerciseId] = {
            best: converted,
            unit: targetUnit,
          };
        }
      });
    });
    return insights;
  }, [settings?.historyInsightsEnabled, settings?.unitSystem, workoutHistory]);

  if (authState.loading) {
    return <WorkoutLoadingShell />;
  }

  if (!authState.user) {
    return (
      <main className="workout-auth-page">
        <WorkoutAuthPanel auth={auth} />
      </main>
    );
  }

  const pageClassName = `workout-page${isDeloadWeek ? ' workout-page--deload' : ''}`;
  const deloadBannerVisible = deloadState.deloadEnabled && isDeloadWeek;
  const dayNickname = plan.dayNames?.[selectedDay]?.trim();
  const headerTitle = dayNickname || 'Workout';
  const dayLabel = DAY_LABELS[selectedDay] || 'Today';
  const isTodaySelected = selectedDay === weekInfo.dayKey;
  const selectedDayLoaded = Boolean(loadedWeightDays[selectedDay]);
  const criticalDataLoaded = planLoaded && settingsLoaded && completionsLoaded && selectedDayLoaded;

  return (
    <main className={pageClassName}>
      <header className="workout-hero workout-hero--settings">
        <div className="workout-hero__content">
          <h1>{headerTitle}</h1>
        </div>
        <div className="workout-hero__actions">
          <button
            type="button"
            className="workout-hero__icon-btn workout-hero__icon-btn--data"
            onClick={() => navigate('/workout/data')}
            onPointerEnter={prefetchWorkoutData}
            onTouchStart={prefetchWorkoutData}
            onFocus={prefetchWorkoutData}
            aria-label="Workout data"
          >
            <img src="/icons/chart.svg" alt="" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="workout-hero__icon-btn"
            onClick={() => navigate('/workout/settings')}
            onPointerEnter={prefetchWorkoutSettings}
            onTouchStart={prefetchWorkoutSettings}
            onFocus={prefetchWorkoutSettings}
            aria-label="Workout settings"
          >
            <img src="/icons/gear.svg" alt="" aria-hidden="true" />
          </button>
        </div>
      </header>
      {deloadBannerVisible && (
        <DeloadBanner percent={deloadState.deloadPercent} />
      )}

      {!isEditing && (
        <section className="workout-panel workout-panel--controls">
          <div className="workout-toolbar">
            <div className="workout-toolbar__day">
              <DaySelector
                selectedDay={selectedDay}
                onSelect={handleSelectDay}
                onReset={() => handleSelectDay(weekInfo.dayKey)}
              />
              {isDeloadWeek && (
                <span className="deload-pill" aria-live="polite">
                  Deload active
                </span>
              )}
            </div>
          </div>
          <div className="workout-progress" aria-busy={!criticalDataLoaded}>
            <div
              className="workout-progress__fill"
              style={{ width: `${criticalDataLoaded ? progress.pct : 0}%` }}
            />
            <span>
              {criticalDataLoaded
                ? `${progress.completedExercises} / ${progress.totalExercises} exercises complete`
                : 'Loading workout…'}
            </span>
          </div>
        </section>
      )}

      {!criticalDataLoaded && !isEditing ? (
        <section className="workout-day-skeleton" aria-busy="true" aria-label="Loading selected workout day">
          <div className="workout-day-skeleton__card" />
          <div className="workout-day-skeleton__card" />
        </section>
      ) : isEditing && editDraft ? (
        <EditPanel
          dayKey={selectedDay}
          dayName={editDraft.dayNames?.[selectedDay] || ''}
          days={editDraft.days}
          intervalPlans={editDraft.intervalPlans?.[selectedDay] || []}
          cardioPlans={editDraft.cardioPlans?.[selectedDay] || []}
          dayOrder={editDraft.dayOrder}
          exerciseLibrary={exerciseLibrary}
          onChange={handlePlanChange}
          onExerciseSelect={handleExerciseSelect}
          onExerciseRename={handleExerciseRename}
          onCopyDay={handleCopyDay}
          onAdd={handleAddExercise}
          onAddInterval={handleAddIntervalItem}
          onAddCardio={handleAddCardioItem}
          onRemove={handleRemoveExercise}
          onRemoveInterval={handleRemoveIntervalItem}
          onRemoveCardio={handleRemoveCardioItem}
          onReorder={handleReorderItem}
          onDayNameChange={handleDayNameChange}
          onIntervalTitleChange={handleIntervalTitleChange}
          onIntervalSegmentChange={handleIntervalSegmentChange}
          onIntervalSegmentAdd={handleAddIntervalSegment}
          onIntervalSegmentRemove={handleRemoveIntervalSegment}
          onCardioChange={handleCardioChange}
          onSave={handleSavePlan}
          onCancel={handleCancelEditing}
          saving={planSaving}
          error={planError}
        />
      ) : (
        <>
          {dayExercises.length === 0 && !hasIntervalContent && !hasCardioContent && (
            <p className="help-text">No exercises yet. Switch to edit mode to design this day.</p>
          )}
          {dayOrder.map((item, index) => {
            if (item.type === 'exercise') {
              const exercise = dayExercises.find((entry) => entry.id === item.id);
              if (!exercise) return null;
              return (
                <ExerciseCard
                  key={exercise.id}
                  exercise={exercise}
                  weights={(
                    !dayWeights[exercise.id]?.exerciseId
                    || !exercise.exerciseId
                    || dayWeights[exercise.id]?.exerciseId === exercise.exerciseId
                  ) ? (dayWeights[exercise.id]?.setWeights || []) : []}
                  unit={settings?.unitSystem || 'lbs'}
                  completion={dayCompletion[exercise.id]}
                  onWeightChange={handleWeightChange}
                  onToggleExerciseComplete={handleToggleExerciseComplete}
                  onToggleSetComplete={handleToggleSetComplete}
                  status={weightStatuses[exercise.id]}
                  deloadState={deloadState}
                  restTimer={restTimer.exerciseId === exercise.id ? restTimer : null}
                  onPauseRestTimer={pauseRestTimer}
                  onResumeRestTimer={resumeRestTimer}
                  onResetRestTimer={resetRestTimer}
                  insight={exercise.exerciseId ? exerciseInsights[exercise.exerciseId] : null}
                />
              );
            }
            if (item.type === 'interval') {
              const intervalPlan = dayIntervalPlans.find((planItem) => planItem.id === item.id);
              if (!intervalPlan || !hasIntervalPlanContent(intervalPlan)) return null;
              const completion = intervalCompletionMap[intervalPlan.id]
                || (legacyIntervalCompletion && dayIntervalPlans.length === 1 ? legacyIntervalCompletion : {});
              return (
                <Fragment key={`interval-${intervalPlan.id}`}>
                  <IntervalPlanView
                    plan={intervalPlan}
                    onStart={() => startIntervalTimer(selectedDay, intervalPlan.id)}
                    onToggleComplete={() => handleToggleIntervalComplete(selectedDay, intervalPlan.id)}
                    isComplete={!!completion.completed}
                  />
                  <IntervalTimerPlayer
                    timer={timerState}
                    intervalId={intervalPlan.id}
                    onPause={pauseIntervalTimer}
                    onResume={resumeIntervalTimer}
                    onReset={resetIntervalTimer}
                    onSkip={skipIntervalSegment}
                    onRestart={restartOrRewindInterval}
                    activeDay={selectedDay}
                  />
                </Fragment>
              );
            }
            if (item.type === 'cardio') {
              const cardioPlan = dayCardioPlans.find((planItem) => planItem.id === item.id);
              if (!cardioPlan || !hasCardioPlanContent(cardioPlan)) return null;
              const completion = cardioCompletionMap[cardioPlan.id]
                || (legacyCardioCompletion && dayCardioPlans.length === 1 ? legacyCardioCompletion : {});
              return (
                <CardioPlanView
                  key={`cardio-${cardioPlan.id}`}
                  plan={cardioPlan}
                  onToggleComplete={() => handleToggleCardioComplete(selectedDay, cardioPlan.id)}
                  isComplete={!!completion.completed}
                />
              );
            }
            return null;
          })}
          {!isEditing && (
            <div className="workout-edit-cta">
              <button className="btn" onClick={handleStartEditing}>
                Edit plan
              </button>
            </div>
          )}
        </>
      )}
      <MobileWorkoutBar
        dayLabel={isTodaySelected ? 'Today' : dayLabel}
        selectorOnly={isEditing}
        onToday={() => handleSelectDay(weekInfo.dayKey)}
        onPreviousDay={() => handleSelectRelativeDay(-1)}
        onNextDay={() => handleSelectRelativeDay(1)}
        onEdit={handleStartEditing}
        onData={() => navigate('/workout/data')}
        editDisabled={!criticalDataLoaded}
        onPrefetchData={prefetchWorkoutData}
      />
    </main>
  );
}

function WorkoutAuthPanel({ auth }) {
  const [mode, setMode] = useState('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => getStoredRememberMe());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const applied = await applyPersistencePreference(auth, rememberMe ? 'local' : 'session');
      if (applied !== 'local' && rememberMe) {
        setRememberMe(false);
        persistRememberMe(false);
      }
      if (mode === 'sign-in') {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        if (password !== confirmPassword) {
          throw new Error('Passwords must match.');
        }
        await createUserWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="todo-auth">
      <section className="todo-auth__intro">
        <h1>Workout Planner</h1>
        <p>Log lifts, plan deloads, and stay accountable with synced workouts across every device.</p>
      </section>

      <section className="todo-auth__panel">
        <div className="todo-auth__tabs">
          <button
            type="button"
            className={mode === 'sign-in' ? 'is-active' : ''}
            onClick={() => setMode('sign-in')}
          >
            Sign in
          </button>
          <button
            type="button"
            className={mode === 'create' ? 'is-active' : ''}
            onClick={() => setMode('create')}
          >
            Create account
          </button>
        </div>

        <form className="todo-auth__form" onSubmit={handleSubmit}>
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
            />
          </label>
          {mode === 'create' && (
            <label>
              Confirm password
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                autoComplete="new-password"
              />
            </label>
          )}
          <label className="remember-toggle" data-active={rememberMe}>
            <input
              type="checkbox"
              checked={rememberMe}
              className="remember-toggle__input"
              onChange={() => {
                const next = !rememberMe;
                setRememberMe(next);
                persistRememberMe(next);
              }}
            />
            <span className="remember-toggle__track" aria-hidden="true">
              <span className="remember-toggle__thumb" />
            </span>
            <span className="remember-toggle__copy">
              <span className="remember-toggle__title">Remember me</span>
              <span className="remember-toggle__hint">Keep yourself signed in on this device.</span>
            </span>
          </label>
          {error && <p className="form-error">{error}</p>}
          <button type="submit" disabled={submitting}>
            {submitting ? 'Please wait…' : mode === 'sign-in' ? 'Sign in' : 'Create account'}
          </button>
        </form>
      </section>
    </div>
  );
}

function DaySelector({ selectedDay, onSelect, onReset }) {
  return (
    <div className="day-selector">
      {DAY_KEYS.map((dayKey) => (
        <button
          key={dayKey}
          className={dayKey === selectedDay ? 'is-active' : ''}
          type="button"
          onClick={() => onSelect(dayKey)}
        >
          {DAY_SHORT_LABELS[dayKey]}
        </button>
      ))}
      <button type="button" className="day-selector__reset" onClick={onReset}>
        Today
      </button>
    </div>
  );
}

function DeloadBanner({ percent }) {
  const pctLabel = Math.round(percent || 0);
  return (
    <div className="deload-banner" role="status" aria-live="polite">
      <strong>DELOAD WEEK ACTIVE</strong>
      <span>Exercise weights reduced by {pctLabel}% this week.</span>
    </div>
  );
}

function MobileWorkoutBar({
  dayLabel,
  selectorOnly = false,
  onToday,
  onPreviousDay,
  onNextDay,
  onEdit,
  onData,
  editDisabled = false,
  onPrefetchData,
}) {
  const dayLabelButtonRef = useRef(null);
  const dayLabelRef = useRef(null);
  const [dayLabelScale, setDayLabelScale] = useState(1);

  useEffect(() => {
    const button = dayLabelButtonRef.current;
    const label = dayLabelRef.current;
    if (!button || !label) return undefined;

    let frameId = 0;
    const measure = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        const availableWidth = Math.max(0, button.clientWidth - 12);
        const labelWidth = label.scrollWidth;
        const nextScale = labelWidth > availableWidth && labelWidth > 0
          ? Math.max(0.55, availableWidth / labelWidth)
          : 1;

        setDayLabelScale((currentScale) => (
          Math.abs(currentScale - nextScale) > 0.01 ? nextScale : currentScale
        ));
      });
    };

    measure();

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(measure)
      : null;
    resizeObserver?.observe(button);
    window.addEventListener('resize', measure);

    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [dayLabel]);

  return (
    <nav className={`mobile-workout-bar${selectorOnly ? ' mobile-workout-bar--selector-only' : ''}`} aria-label="Workout actions">
      <div className={`mobile-workout-bar__actions${selectorOnly ? ' mobile-workout-bar__actions--selector-only' : ''}`}>
        <div className="mobile-day-stepper" role="group" aria-label="Change workout day">
          <button type="button" onClick={onPreviousDay} aria-label="Previous day">
            <span className="mobile-day-stepper__arrow" aria-hidden="true">‹</span>
          </button>
          <button ref={dayLabelButtonRef} type="button" onClick={onToday} aria-label="Go to today">
            <span
              ref={dayLabelRef}
              className="mobile-day-stepper__label"
              style={{ '--mobile-day-label-scale': dayLabelScale }}
            >
              {dayLabel}
            </span>
          </button>
          <button type="button" onClick={onNextDay} aria-label="Next day">
            <span className="mobile-day-stepper__arrow" aria-hidden="true">›</span>
          </button>
        </div>
        {!selectorOnly && (
          <>
            <button type="button" onClick={onEdit} disabled={editDisabled}>Edit</button>
            <button
              type="button"
              onClick={onData}
              onPointerEnter={onPrefetchData}
              onTouchStart={onPrefetchData}
              onFocus={onPrefetchData}
            >
              Data
            </button>
          </>
        )}
      </div>
    </nav>
  );
}

function ExerciseCard({
  exercise,
  weights,
  unit,
  completion,
  onWeightChange,
  onToggleExerciseComplete,
  onToggleSetComplete,
  status,
  deloadState,
  restTimer,
  onPauseRestTimer,
  onResumeRestTimer,
  onResetRestTimer,
  insight,
}) {
  const [expanded, setExpanded] = useState(true);
  const [showingBase, setShowingBase] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const sets = Number(exercise.sets) || 0;
  const repsLabel = exercise.reps ? exercise.reps.toString() : 'reps';
  const setWeights = Array.from({ length: sets }, (_, idx) => weights?.[idx] ?? '');
  const completedSets = Array.from({ length: sets }, (_, idx) =>
    Boolean(completion?.completedSets?.[idx] || (completion?.completed && !Array.isArray(completion?.completedSets)))
  );
  const isCompleted = completion?.completed || (sets > 0 && completedSets.every(Boolean));
  const deloadActive = Boolean(deloadState?.deloadEnabled && deloadState.isDeloadWeek);
  const deloadPercent = deloadState?.deloadPercent ?? 15;

  useEffect(() => {
    setShowingBase(false);
    setEditingIndex(null);
  }, [exercise.id, deloadActive]);

  const handleToggleBase = () => {
    setShowingBase((prev) => !prev);
  };

  const handleCardToggle = () => {
    onToggleExerciseComplete(exercise.id, sets, !isCompleted);
  };

  const handleToggleDetails = (event) => {
    event.stopPropagation();
    setExpanded((prev) => !prev);
  };

  const handleCardClick = (event) => {
    const target = event.target;
    if (
      target.closest('.exercise-card__toggle')
      || target.closest('.set-row__input')
      || target.closest('.set-row__done')
      || target.closest('.set-row__base-toggle')
      || target.closest('.rest-timer')
    ) {
      return;
    }
    handleCardToggle();
  };

  const handleCardKeyDown = (event) => {
    if (event.target instanceof HTMLInputElement) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleCardToggle();
    }
  };

  const cardClasses = ['exercise-card'];
  cardClasses.push(expanded ? 'is-expanded' : 'is-collapsed');
  if (isCompleted) cardClasses.push('is-complete');
  if (deloadActive) cardClasses.push('exercise-card--deload');

  return (
    <article
      className={cardClasses.join(' ')}
      tabIndex={0}
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
    >
      <div className="exercise-card__head">
        <div className="exercise-card__title exercise-card__title--with-meta">
          <div className="exercise-card__title-text">
            <h3>{exercise.name}</h3>
            <div className="exercise-card__title-right">
              {isCompleted && <span className="exercise-card__badge">Completed</span>}
              <button
                type="button"
                className="exercise-card__toggle"
                onClick={handleToggleDetails}
                aria-expanded={expanded}
                aria-label={expanded ? 'Hide details' : 'Show details'}
              >
                <span aria-hidden="true">{expanded ? '−' : '+'}</span>
              </button>
            </div>
          </div>
          <div className="exercise-card__meta-line">
            <span className="exercise-card__sets">{sets} sets × {repsLabel}</span>
            {exercise.superset && (
              <span className="set-row__base-indicator">Superset</span>
            )}
            {deloadActive && showingBase && (
              <span className="set-row__base-indicator">Base</span>
            )}
            {insight?.best !== undefined && (
              <span className="set-row__base-indicator">
                Best: {formatWeightValue(insight.best)} {insight.unit}
              </span>
            )}
            {deloadActive && (
              <button
                type="button"
                className="set-row__base-toggle"
                onClick={handleToggleBase}
              >
                {showingBase ? 'Hide base' : 'View base'}
              </button>
            )}
          </div>
        </div>
      </div>
      {expanded && (
        <div className="exercise-card__body">
          <div className="set-grid set-grid--simple">
            {setWeights.map((value, idx) => {
              const baseRaw = value === undefined || value === null ? '' : value.toString();
              const numericBase = parseNumericWeight(baseRaw);
              const canAutoDeload = deloadActive && numericBase !== null;
              const deloadedValue = canAutoDeload
                ? formatWeightValue(applyDeloadToValue(numericBase, deloadPercent)) || ''
                : '';
              const isEditing = editingIndex === idx;
              const displayValue = (!isEditing && deloadActive && !showingBase && deloadedValue)
                ? deloadedValue
                : baseRaw;
              return (
                <div key={idx} className={`set-row${completedSets[idx] ? ' is-done' : ''}`}>
                  <button
                    type="button"
                    className="set-row__done"
                    onClick={() => onToggleSetComplete(exercise, idx, !completedSets[idx])}
                    aria-pressed={completedSets[idx]}
                    aria-label={`Mark set ${idx + 1} ${completedSets[idx] ? 'incomplete' : 'complete'}`}
                  >
                    <span aria-hidden="true">{completedSets[idx] ? '✓' : ''}</span>
                  </button>
                  <span className="set-row__label">Set {idx + 1}</span>
                  <input
                    className="set-row__input"
                    type="text"
                    value={displayValue === '' ? '' : displayValue}
                    placeholder={unit}
                    onFocus={() => setEditingIndex(idx)}
                    onBlur={() => setEditingIndex((current) => (current === idx ? null : current))}
                    onChange={(event) =>
                      onWeightChange(exercise.id, idx, event.target.value, {
                        libraryExerciseId: exercise.exerciseId,
                      })
                    }
                  />
                  <span className="set-row__unit">{unit}</span>
                  <div className="set-row__meta">
                    {deloadActive && isEditing && (
                      <span className="set-row__badge set-row__badge--base">
                        Editing base
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <ExerciseStatus status={status} />
          {restTimer && (
            <div className="rest-timer">
              <div>
                <span className="tag">Rest</span>
                <strong>{formatSeconds(restTimer.remaining)}</strong>
              </div>
              <div className="rest-timer__actions">
                {restTimer.isRunning ? (
                  <button type="button" className="btn btn--ghost" onClick={onPauseRestTimer}>Pause</button>
                ) : (
                  <button type="button" className="btn btn--secondary" onClick={onResumeRestTimer} disabled={restTimer.remaining <= 0}>
                    Resume
                  </button>
                )}
                <button type="button" className="btn btn--ghost" onClick={onResetRestTimer}>Clear</button>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function ExerciseNameInput({ value, exerciseLibrary, onChange, onSelect, onRename }) {
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef(null);
  const query = normalizeExerciseName(value);
  const options = useMemo(() => {
    const source = Array.isArray(exerciseLibrary) ? exerciseLibrary : [];
    if (!query) return source.slice(0, 12);
    return source
      .filter((exercise) => normalizeExerciseName(exercise.name).includes(query))
      .slice(0, 12);
  }, [exerciseLibrary, query]);
  const exactExercise = useMemo(
    () => (exerciseLibrary || []).find((exercise) => normalizeExerciseName(exercise.name) === query),
    [exerciseLibrary, query],
  );

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (exercise) => {
    onSelect(exercise);
    setIsOpen(false);
  };

  const handleAdd = () => {
    const name = (value || '').trim();
    if (!name) return;
    handleSelect({ name });
  };

  const handleRename = () => {
    if (!exactExercise) return;
    const nextName = window.prompt('Edit exercise name', exactExercise.name);
    if (!nextName || !nextName.trim()) return;
    onRename(exactExercise, nextName.trim());
    setIsOpen(false);
  };

  return (
    <div className="exercise-name-field" ref={wrapperRef}>
      <input
        type="text"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        autoComplete="off"
      />
      {isOpen && (
        <div className="exercise-name-menu">
          {options.map((exercise) => (
            <button
              key={exercise.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => handleSelect(exercise)}
            >
              {exercise.name}
            </button>
          ))}
          {query && !exactExercise && (
            <button
              type="button"
              className="exercise-name-menu__create"
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleAdd}
            >
              Add "{value.trim()}"
            </button>
          )}
          <div className="exercise-name-menu__actions">
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleAdd}
              disabled={!value.trim()}
            >
              Add an exercise
            </button>
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleRename}
              disabled={!exactExercise}
            >
              Edit exercise name
            </button>
          </div>
          {!options.length && (!query || exactExercise) && (
            <span className="exercise-name-menu__empty">No exercises found</span>
          )}
        </div>
      )}
    </div>
  );
}

function EditPanel({
  dayKey,
  dayName,
  days,
  intervalPlans,
  cardioPlans,
  dayOrder,
  exerciseLibrary,
  onChange,
  onExerciseSelect,
  onExerciseRename,
  onCopyDay,
  onAdd,
  onAddInterval,
  onAddCardio,
  onRemove,
  onRemoveInterval,
  onRemoveCardio,
  onReorder,
  onDayNameChange,
  onIntervalTitleChange,
  onIntervalSegmentChange,
  onIntervalSegmentAdd,
  onIntervalSegmentRemove,
  onCardioChange,
  onSave,
  onCancel,
  saving,
  error,
}) {
  const [copySourceDay, setCopySourceDay] = useState('');
  const [pendingDuplicate, setPendingDuplicate] = useState(false);
  const exercises = days?.[dayKey] || [];
  const exerciseIndexById = new Map(
    exercises.filter((exercise) => exercise?.id).map((exercise, index) => [exercise.id, index]),
  );
  const orderedItems = normalizeDayOrder(
    dayOrder,
    days,
    { [dayKey]: intervalPlans },
    { [dayKey]: cardioPlans },
    { includeEmpty: true },
  )[dayKey] || [];
  const [pendingDelete, setPendingDelete] = useState(null);

  useEffect(() => {
    setPendingDelete(null);
    setPendingDuplicate(false);
  }, [dayKey]);

  const isPendingDelete = (type, id) => pendingDelete?.type === type && pendingDelete?.id === id;
  const requestDelete = (type, id) => {
    setPendingDelete((prev) => (prev?.type === type && prev?.id === id ? null : { type, id }));
  };
  return (
    <div className="workout-edit">
      <div className="workout-edit__toolbar">
        <button className="btn btn--ghost" onClick={onCancel}>Cancel</button>
        <button className="btn" onClick={onSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save plan'}
        </button>
      </div>
      <label>
        Day name
        <input
          type="text"
          value={dayName || ''}
          placeholder="e.g., Chest & Tris"
          onChange={(event) => onDayNameChange(dayKey, event.target.value)}
        />
      </label>
      {error && <p className="form-error">{error}</p>}
      {exercises.length === 0 && (
        <p className="help-text">No exercises yet. Add one to start building this day.</p>
      )}
      {orderedItems.map((item, orderIndex) => {
        if (item.type === 'exercise') {
          const exerciseIndex = exerciseIndexById.get(item.id);
          const exercise = exerciseIndex !== undefined ? exercises[exerciseIndex] : null;
          if (!exercise) return null;
          return (
            <article key={exercise.id || orderIndex} className="exercise-editor">
              <div className="exercise-editor__grid">
                <label>
                  Name
                  <ExerciseNameInput
                    value={exercise.name}
                    exerciseLibrary={exerciseLibrary}
                    onChange={(value) => {
                      onChange(dayKey, exerciseIndex, 'name', value);
                      onChange(dayKey, exerciseIndex, 'exerciseId', '');
                    }}
                    onSelect={(libraryExercise) => onExerciseSelect(dayKey, exerciseIndex, libraryExercise)}
                    onRename={(libraryExercise, nextName) =>
                      onExerciseRename(dayKey, exerciseIndex, libraryExercise, nextName)
                    }
                  />
                </label>
                <label>
                  Sets
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={exercise.sets}
                    onChange={(event) => {
                      const digitsOnly = event.target.value.replace(/\D/g, '');
                      onChange(dayKey, exerciseIndex, 'sets', digitsOnly ? Number(digitsOnly) : '');
                    }}
                  />
                </label>
                <label>
                  Reps
                  <input
                    type="text"
                    value={exercise.reps ?? ''}
                    placeholder="e.g., 8-10 reps or ✅"
                    onChange={(event) => onChange(dayKey, exerciseIndex, 'reps', event.target.value)}
                  />
                </label>
                <label className="exercise-editor__superset" data-active={Boolean(exercise.superset)}>
                  <input
                    type="checkbox"
                    checked={Boolean(exercise.superset)}
                    onChange={(event) => onChange(dayKey, exerciseIndex, 'superset', event.target.checked)}
                  />
                  <span className="exercise-editor__superset-track" aria-hidden="true">
                    <span className="exercise-editor__superset-thumb" />
                  </span>
                  <span className="exercise-editor__superset-text">Superset</span>
                </label>
              </div>
              <div className="exercise-editor__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onReorder(dayKey, orderIndex, -1)}
                  disabled={orderIndex === 0}
                >
                  Move up
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onReorder(dayKey, orderIndex, 1)}
                  disabled={orderIndex === orderedItems.length - 1}
                >
                  Move down
                </button>
                {isPendingDelete('exercise', exercise.id) ? (
                  <div className="interval-plan-confirm">
                    <span className="interval-plan-confirm__label">Delete this exercise?</span>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        onRemove(dayKey, exerciseIndex);
                        setPendingDelete(null);
                      }}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setPendingDelete(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => requestDelete('exercise', exercise.id)}
                    aria-label="Remove exercise"
                  >
                    <img src="/icons/trash.svg" alt="" aria-hidden="true" />
                  </button>
                )}
              </div>
            </article>
          );
        }
        if (item.type === 'interval') {
          const intervalPlan = intervalPlans.find((plan) => plan.id === item.id);
          if (!intervalPlan) return null;
          return (
            <article key={`interval-${orderIndex}`} className="exercise-editor">
              <IntervalPlanEditor
                plan={intervalPlan}
                onTitleChange={(value) => onIntervalTitleChange(dayKey, intervalPlan.id, value)}
                onSegmentChange={(index, field, value) =>
                  onIntervalSegmentChange(dayKey, intervalPlan.id, index, field, value)
                }
                onAddSegment={() => onIntervalSegmentAdd(dayKey, intervalPlan.id)}
                onRemoveSegment={(index) => onIntervalSegmentRemove(dayKey, intervalPlan.id, index)}
              />
              <div className="exercise-editor__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onReorder(dayKey, orderIndex, -1)}
                  disabled={orderIndex === 0}
                >
                  Move up
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onReorder(dayKey, orderIndex, 1)}
                  disabled={orderIndex === orderedItems.length - 1}
                >
                  Move down
                </button>
                {isPendingDelete('interval', intervalPlan.id) ? (
                  <div className="interval-plan-confirm">
                    <span className="interval-plan-confirm__label">Delete this interval timer?</span>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        onRemoveInterval(dayKey, intervalPlan.id);
                        setPendingDelete(null);
                      }}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setPendingDelete(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => requestDelete('interval', intervalPlan.id)}
                    aria-label="Remove interval timer"
                  >
                    <img src="/icons/trash.svg" alt="" aria-hidden="true" />
                  </button>
                )}
              </div>
            </article>
          );
        }
        if (item.type === 'cardio') {
          const cardioPlan = cardioPlans.find((plan) => plan.id === item.id);
          if (!cardioPlan) return null;
          return (
            <article key={`cardio-${orderIndex}`} className="exercise-editor">
              <CardioPlanEditor
                plan={cardioPlan}
                onChange={(field, value) => onCardioChange(dayKey, cardioPlan.id, field, value)}
              />
              <div className="exercise-editor__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onReorder(dayKey, orderIndex, -1)}
                  disabled={orderIndex === 0}
                >
                  Move up
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onReorder(dayKey, orderIndex, 1)}
                  disabled={orderIndex === orderedItems.length - 1}
                >
                  Move down
                </button>
                {isPendingDelete('cardio', cardioPlan.id) ? (
                  <div className="interval-plan-confirm">
                    <span className="interval-plan-confirm__label">Delete this cardio plan?</span>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        onRemoveCardio(dayKey, cardioPlan.id);
                        setPendingDelete(null);
                      }}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setPendingDelete(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => requestDelete('cardio', cardioPlan.id)}
                    aria-label="Remove cardio plan"
                  >
                    <img src="/icons/trash.svg" alt="" aria-hidden="true" />
                  </button>
                )}
              </div>
            </article>
          );
        }
        return null;
      })}
      <div className="workout-edit__add-actions">
        <button className="btn btn--secondary" type="button" onClick={() => onAdd(dayKey)}>
          Add Exercise
        </button>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={() => onAddInterval(dayKey)}
        >
          Add Interval Timer
        </button>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={() => onAddCardio(dayKey)}
        >
          Add Cardio Plan
        </button>
      </div>
      <div className="quick-edit-panel">
        <div className="quick-edit-panel__copy">
          <label>
            <select
              value={copySourceDay}
              onChange={(event) => {
                const sourceDay = event.target.value;
                setCopySourceDay(sourceDay);
                setPendingDuplicate(false);
              }}
              aria-label="Copy from day"
            >
              <option value="">Choose day</option>
              {DAY_KEYS.filter((key) => key !== dayKey).map((key) => (
                <option key={key} value={key}>{DAY_LABELS[key]}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="quick-edit-panel__duplicate">
          {pendingDuplicate ? (
            <div className="interval-plan-confirm">
              <span className="interval-plan-confirm__label">
                Duplicate {DAY_LABELS[copySourceDay] || 'selected day'}?
              </span>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setPendingDuplicate(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => {
                  onCopyDay(copySourceDay, dayKey);
                  setCopySourceDay('');
                  setPendingDuplicate(false);
                }}
                disabled={!copySourceDay}
              >
                Confirm
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setPendingDuplicate(true)}
              disabled={!copySourceDay}
            >
              Duplicate day
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function IntervalPlanView({ plan, onStart, onToggleComplete, isComplete }) {
  if (!plan) return null;
  const hasSegments = Array.isArray(plan.segments) && plan.segments.length > 0;
  if (!plan.title && !hasSegments) return null;
  const [expanded, setExpanded] = useState(true);
  const handleCardClick = (event) => {
    if (event.target.closest('button') || event.target.closest('input')) return;
    onToggleComplete();
  };
  const handleKeyDown = (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onToggleComplete();
    }
  };
  return (
    <article
      className={`exercise-card interval-card${expanded ? ' is-expanded' : ' is-collapsed'}${isComplete ? ' is-complete' : ''}`}
      tabIndex={0}
      role="button"
      onClick={handleCardClick}
      onKeyDown={handleKeyDown}
    >
      <div className="exercise-card__head">
        <div className="exercise-card__title">
          <h3>{plan.title || 'Interval Timer'}</h3>
          <div className="interval-card__header-right">
            {isComplete && <span className="exercise-card__badge">Completed</span>}
            <span className="interval-total">
              <span className="interval-total__value">
                {formatDurationLabel(getIntervalPlanTotalSeconds(plan))}
              </span>
            </span>
            <button
              type="button"
              className="exercise-card__toggle"
              aria-expanded={expanded}
              aria-label={expanded ? 'Hide interval details' : 'Show interval details'}
              onClick={(event) => {
                event.stopPropagation();
                setExpanded((prev) => !prev);
              }}
            >
              <span aria-hidden="true">{expanded ? '−' : '+'}</span>
            </button>
          </div>
        </div>
        <div className="exercise-card__meta">
          <button
            type="button"
            className="btn interval-card__start"
            onClick={(event) => { event.stopPropagation(); onStart(); }}
            disabled={!hasSegments}
          >
            Start
          </button>
        </div>
      </div>
      {expanded && hasSegments && (
        <div className="exercise-card__body">
          <ul className="interval-list">
            {plan.segments.map((segment, index) => (
              <li key={`${segment.label}-${index}`} className="interval-list__item">
                <span className="interval-list__label">
                  {segment.label || `Interval ${index + 1}`}
                  {Number(segment.repeat) > 1 && (
                    <span className="interval-list__rep">Repeat x{segment.repeat}</span>
                  )}
                </span>
                <span className="interval-list__duration">{segment.duration || '--'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

function IntervalTimerPlayer({ timer, intervalId, onPause, onResume, onReset, onSkip, onRestart, activeDay }) {
  if (!timer.dayKey || timer.dayKey !== activeDay || !timer.segments.length || timer.intervalId !== intervalId) {
    return null;
  }
  const current = timer.segments[timer.currentIndex];
  const next = timer.segments[timer.currentIndex + 1];
  const isRunning = timer.isRunning && timer.remaining > 0;
  const totalRemainingSeconds = timer.segments.length
    ? timer.remaining
      + timer.segments
        .slice(timer.currentIndex + 1)
        .reduce((sum, segment) => sum + (segment.durationSeconds || 0), 0)
    : 0;
  return (
    <section className="interval-player">
      <div className="interval-player__time">
        <p className="interval-player__label">{current?.label || timer.title}</p>
        <div className="interval-player__clock">{formatSeconds(timer.remaining)}</div>
        {isRunning && (
          <p className="help-text">Total time left: {formatDurationLabel(totalRemainingSeconds)}</p>
        )}
        {next && <p className="help-text">Next: {next.label}</p>}
      </div>
      <div className="interval-player__controls">
        <button
          type="button"
          className="btn btn--secondary interval-control"
          onClick={onRestart}
          aria-label="Restart or go back"
        >
          ←
        </button>
        {isRunning ? (
          <button type="button" className="btn btn--secondary" onClick={onPause}>
            Pause
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            onClick={onResume}
            disabled={!timer.segments.length}
          >
            Resume
          </button>
        )}
        <button
          type="button"
          className="btn btn--secondary interval-control"
          onClick={onSkip}
          aria-label="Skip interval"
        >
          →
        </button>
        <button type="button" className="btn btn--ghost" onClick={onReset} aria-label="Reset timer">
          Reset
        </button>
      </div>
    </section>
  );
}

function CardioPlanView({ plan, onToggleComplete, isComplete }) {
  if (!plan) return null;
  if (!(plan.title || plan.duration || plan.notes)) {
    return null;
  }
  const [expanded, setExpanded] = useState(true);
  const handleCardClick = (event) => {
    if (event.target.closest('button') || event.target.closest('input') || event.target.closest('textarea')) {
      return;
    }
    onToggleComplete();
  };
  const handleKeyDown = (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement || event.target instanceof HTMLTextAreaElement) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onToggleComplete();
    }
  };
  return (
    <article
      className={`exercise-card cardio-card${expanded ? ' is-expanded' : ' is-collapsed'}${isComplete ? ' is-complete' : ''}`}
      tabIndex={0}
      role="button"
      onClick={handleCardClick}
      onKeyDown={handleKeyDown}
    >
      <div className="exercise-card__head">
        <div className="exercise-card__title">
          <h3>{plan.title || 'Cardio Plan'}</h3>
          <div className="exercise-card__title-right">
            {isComplete && <span className="exercise-card__badge">Completed</span>}
            <button
              type="button"
              className="exercise-card__toggle"
              aria-expanded={expanded}
              aria-label={expanded ? 'Hide cardio details' : 'Show cardio details'}
              onClick={(event) => {
                event.stopPropagation();
                setExpanded((prev) => !prev);
              }}
            >
              <span aria-hidden="true">{expanded ? '−' : '+'}</span>
            </button>
          </div>
        </div>
        <div className="exercise-card__meta">
        </div>
      </div>
      {expanded && (
        <div className="exercise-card__body">
          {plan.duration && <p><strong>Duration:</strong> {plan.duration}</p>}
          {plan.notes && <p className="help-text">{plan.notes}</p>}
        </div>
      )}
    </article>
  );
}

function IntervalPlanEditor({ plan, onTitleChange, onSegmentChange, onAddSegment, onRemoveSegment }) {
  const currentPlan = plan || { title: '', segments: [] };
  return (
    <section className="interval-editor">
      <h3>Interval Timer</h3>
      <label className="interval-editor__title">
        Title
        <input
          type="text"
          value={currentPlan.title || ''}
          onChange={(event) => onTitleChange(event.target.value)}
          placeholder="e.g., Abs Flow"
        />
      </label>
          <div className="interval-editor__segments">
            {(currentPlan.segments || []).map((segment, index) => (
              <div key={index} className="interval-editor__row">
                <input
                  className="interval-editor__name"
                  type="text"
                  value={segment.label || ''}
                  placeholder="Move name"
                  onChange={(event) => onSegmentChange(index, 'label', event.target.value)}
                />
                <div className="interval-editor__duration">
                  <input
                    type="number"
                    min="0"
                    value={segment.minutes || ''}
                    placeholder="Min"
                    onChange={(event) => onSegmentChange(index, 'minutes', event.target.value)}
                  />
                  <span> : </span>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    value={segment.seconds || ''}
                    placeholder="Sec"
                    onChange={(event) => onSegmentChange(index, 'seconds', event.target.value)}
                  />
                </div>
                <input
                  className="interval-editor__repeat"
                  type="number"
                  min="1"
                  value={segment.repeat || '1'}
                  placeholder="x"
                  onChange={(event) => onSegmentChange(index, 'repeat', event.target.value)}
                />
                <button
                  type="button"
                  className="icon-button interval-editor__delete"
              onClick={() => onRemoveSegment(index)}
              aria-label="Remove interval"
            >
              <img src="/icons/trash.svg" alt="" aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn--secondary" onClick={onAddSegment}>
          Add interval
        </button>
      </div>
    </section>
  );
}

function CardioPlanEditor({ plan, onChange }) {
  const currentPlan = plan || { title: '', duration: '', notes: '' };
  return (
    <section className="cardio-editor">
      <h3>Cardio Plan</h3>
      <label>
        Title
        <input
          type="text"
          value={currentPlan.title || ''}
          onChange={(event) => onChange('title', event.target.value)}
          placeholder="e.g., HIIT + Abs"
        />
      </label>
      <label>
        Duration / Structure
        <input
          type="text"
          value={currentPlan.duration || ''}
          onChange={(event) => onChange('duration', event.target.value)}
          placeholder="e.g., 20 min intervals"
        />
      </label>
      <label>
        Notes
        <textarea
          value={currentPlan.notes || ''}
          onChange={(event) => onChange('notes', event.target.value)}
          placeholder="Detail the cardio plan..."
        />
      </label>
    </section>
  );
}

export default WorkoutHub;
