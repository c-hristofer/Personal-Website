import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getPreviousWeekId, getWeekInfo, getWeekStartDateFromId } from '../../workout/date';
import {
  computeWeekExerciseSummaries,
  deleteExerciseLibraryItem,
  getWorkoutCompletions,
  normalizeExerciseName,
  renameExerciseLibraryItem,
  subscribeToCompletions,
  subscribeToExerciseLibrary,
  subscribeToPlan,
  subscribeToSettings,
  subscribeToWeights,
  subscribeToWorkoutHistory,
  updateSettings,
  upsertExerciseLibraryItem,
  upsertWorkoutHistory,
} from '../../workout/service';
import {
  computeDeloadState,
  convertUnitValue,
} from '../../workout/utils';
import '../../styles/style.css';

const RANGE_OPTIONS = [8, 12, 24];
const MAX_SERIES = 4;
const CHART_COLORS = ['#F5222D', '#1677FF', '#FAAD14', '#52C41A'];
const WorkoutDataChart = lazy(() => import('./workout-data-chart'));

const csvEscape = (value) => {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes('"') || str.includes(',') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const weekLabelFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});

const formatWeekLabel = (weekId) => {
  const date = getWeekStartDateFromId(weekId);
  if (!date) return weekId;
  return weekLabelFormatter.format(date);
};

function WorkoutData() {
  const navigate = useNavigate();
  const auth = getAuth();
  const [authState, setAuthState] = useState({ user: null, loading: true });
  const [settings, setSettings] = useState(null);
  const [history, setHistory] = useState([]);
  const [plan, setPlan] = useState(null);
  const [weights, setWeights] = useState({});
  const [completions, setCompletions] = useState({ dayData: {} });
  const [exerciseLibrary, setExerciseLibrary] = useState([]);
  const [rangeWeeks, setRangeWeeks] = useState(12);
  const [selectedExercises, setSelectedExercises] = useState([]);
  const [exerciseSearch, setExerciseSearch] = useState('');
  const [librarySearch, setLibrarySearch] = useState('');
  const [newExerciseName, setNewExerciseName] = useState('');
  const [editingExerciseId, setEditingExerciseId] = useState('');
  const [editingExerciseName, setEditingExerciseName] = useState('');
  const [pendingDeleteExerciseId, setPendingDeleteExerciseId] = useState('');
  const [libraryStatus, setLibraryStatus] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [weekInfo, setWeekInfo] = useState(() => getWeekInfo());
  const chartRef = useRef(null);
  const dropdownRef = useRef(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthState({ user, loading: false });
    });
    return () => unsub();
  }, [auth]);

  useEffect(() => {
    const id = setInterval(() => setWeekInfo(getWeekInfo()), 60 * 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!authState.user) {
      setSettings(null);
      setHistory([]);
      setPlan(null);
      setWeights({});
      setCompletions({ dayData: {} });
      setExerciseLibrary([]);
      return;
    }
    const unsubSettings = subscribeToSettings(authState.user.uid, (data) => setSettings(data));
    const unsubHistory = subscribeToWorkoutHistory(authState.user.uid, 52, (docs) => {
      setHistory(docs);
    });
    const unsubPlan = subscribeToPlan(authState.user.uid, (data) => {
      setPlan(data);
    });
    const unsubWeights = subscribeToWeights(authState.user.uid, (data) => {
      setWeights(data);
    });
    const unsubCompletions = subscribeToCompletions(authState.user.uid, weekInfo.weekId, (data) => {
      setCompletions(data);
    });
    const unsubExercises = subscribeToExerciseLibrary(authState.user.uid, (data) => {
      setExerciseLibrary(data);
    });
    return () => {
      unsubSettings();
      unsubHistory();
      unsubPlan();
      unsubWeights();
      unsubCompletions();
      unsubExercises();
    };
  }, [authState.user, weekInfo.weekId]);

  const exerciseLibraryMap = useMemo(
    () => exerciseLibrary.reduce((acc, exercise) => {
      acc[exercise.id] = exercise;
      return acc;
    }, {}),
    [exerciseLibrary],
  );

  const currentWeekHistory = useMemo(() => {
    if (!plan?.days || !weekInfo.weekId) return null;
    const exerciseSummaries = computeWeekExerciseSummaries(
      plan.days,
      weights,
      exerciseLibraryMap,
      completions.dayData,
    );
    if (!Object.keys(exerciseSummaries).length) return null;
    return {
      weekId: weekInfo.weekId,
      weekStartISO: weekInfo.weekId,
      unitSystem: settings?.unitSystem || 'lbs',
      exerciseSummaries,
      updatedAt: new Date().toISOString(),
      isLiveCurrentWeek: true,
    };
  }, [
    plan?.days,
    weights,
    exerciseLibraryMap,
    completions.dayData,
    weekInfo.weekId,
    settings?.unitSystem,
  ]);

  useEffect(() => {
    const user = authState.user;
    if (!user || !plan?.days || !settings || !weekInfo.weekId) return undefined;
    const previousWeekId = getPreviousWeekId(weekInfo.weekId);
    if (!previousWeekId || settings.lastArchivedWeekId === previousWeekId) {
      return undefined;
    }

    let cancelled = false;
    const archivePreviousWeek = async () => {
      try {
        const previousCompletions = await getWorkoutCompletions(user.uid, previousWeekId);
        if (cancelled) return;
        const exerciseSummaries = computeWeekExerciseSummaries(
          plan.days,
          weights,
          exerciseLibraryMap,
          previousCompletions.dayData,
          { completedOnly: true },
        );
        if (cancelled) return;
        await upsertWorkoutHistory(user.uid, previousWeekId, {
          unitSystem: settings.unitSystem || 'lbs',
          exerciseSummaries,
        });
        if (cancelled) return;
        await updateSettings(user.uid, {
          lastArchivedWeekId: previousWeekId,
          lastArchivedAt: new Date().toISOString(),
        });
      } catch (error) {
        console.error('Failed to archive previous workout week from data page', error);
      }
    };

    archivePreviousWeek();
    return () => {
      cancelled = true;
    };
  }, [
    authState.user,
    plan?.days,
    settings,
    weekInfo.weekId,
    weights,
    exerciseLibraryMap,
  ]);

  const displayHistory = useMemo(() => {
    const byWeekId = new Map();
    history.forEach((doc) => {
      const weekId = doc?.weekId || doc?.weekStartISO;
      if (!weekId) return;
      byWeekId.set(weekId, {
        ...doc,
        weekId,
        weekStartISO: doc.weekStartISO || weekId,
      });
    });
    if (currentWeekHistory?.weekId) {
      byWeekId.set(currentWeekHistory.weekId, currentWeekHistory);
    }
    return Array.from(byWeekId.values());
  }, [history, currentWeekHistory]);

  const sortedHistory = useMemo(
    () => [...displayHistory].sort((a, b) => (a.weekId || '').localeCompare(b.weekId || '')),
    [displayHistory]
  );

  const filteredHistory = useMemo(() => {
    if (!rangeWeeks || sortedHistory.length <= rangeWeeks) {
      return sortedHistory;
    }
    return sortedHistory.slice(sortedHistory.length - rangeWeeks);
  }, [rangeWeeks, sortedHistory]);

  const exerciseOptions = useMemo(() => {
    const map = new Map();
    exerciseLibrary.forEach((exercise) => {
      if (exercise?.id && exercise?.name) {
        map.set(exercise.id, { id: exercise.id, name: exercise.name });
      }
    });
    sortedHistory.forEach((doc) => {
      const summaries = doc.exerciseSummaries || {};
      Object.keys(summaries).forEach((exerciseId) => {
        const name = summaries[exerciseId]?.name || 'Exercise';
        const key = summaries[exerciseId]?.exerciseId || exerciseId;
        if (!map.has(key)) {
          map.set(key, { id: key, name });
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [exerciseLibrary, sortedHistory]);

  useEffect(() => {
    if (!exerciseOptions.length) {
      setIsDropdownOpen(false);
      setExerciseSearch('');
    }
  }, [exerciseOptions.length]);

  const getColorForIndex = (index) => CHART_COLORS[index % CHART_COLORS.length];

  const filteredExerciseOptions = useMemo(() => {
    const query = exerciseSearch.trim().toLowerCase();
    if (!query) return exerciseOptions;
    return exerciseOptions.filter((option) => option.name.toLowerCase().includes(query));
  }, [exerciseOptions, exerciseSearch]);

  const filteredExerciseLibrary = useMemo(() => {
    const query = normalizeExerciseName(librarySearch);
    if (!query) return exerciseLibrary;
    return exerciseLibrary.filter((exercise) =>
      normalizeExerciseName(exercise.name).includes(query)
    );
  }, [exerciseLibrary, librarySearch]);

  useEffect(() => {
    if (!selectedExercises.length) return;
    const validIds = new Set(exerciseOptions.map((option) => option.id));
    if (selectedExercises.every((id) => validIds.has(id))) {
      return;
    }
    setSelectedExercises((prev) => prev.filter((id) => validIds.has(id)));
  }, [exerciseOptions, selectedExercises]);

  const deloadState = useMemo(
    () => computeDeloadState(settings, weekInfo.weekId),
    [settings, weekInfo.weekId]
  );
  const isDeloadWeek = deloadState.isDeloadWeek && deloadState.deloadEnabled;
  const unitLabel = (settings?.unitSystem || 'lbs').toUpperCase();

  const chartData = useMemo(() => {
    const targetUnit = settings?.unitSystem || 'lbs';
    return filteredHistory.map((doc) => {
      const point = {
        weekId: doc.weekId,
        label: formatWeekLabel(doc.weekId),
      };
      const mergedByExerciseId = new Map();
      Object.entries(doc.exerciseSummaries || {}).forEach(([summaryId, summary]) => {
        const key = summary?.exerciseId || summaryId;
        if (!mergedByExerciseId.has(key)) {
          mergedByExerciseId.set(key, []);
        }
        if (summary?.value !== undefined && summary.value !== null) {
          mergedByExerciseId.get(key).push(Number(summary.value));
        }
      });
      selectedExercises.forEach((exerciseId) => {
        const values = mergedByExerciseId.get(exerciseId) || [];
        if (values.length) {
          const maxValue = Math.max(...values);
          const converted = convertUnitValue(
            maxValue,
            doc.unitSystem || 'lbs',
            targetUnit
          );
          point[exerciseId] = Number.isFinite(converted)
            ? Math.round(converted * 100) / 100
            : null;
        } else {
          point[exerciseId] = null;
        }
      });
      return point;
    });
  }, [filteredHistory, selectedExercises, settings?.unitSystem]);

  const chartSeries = useMemo(
    () => selectedExercises.map((exerciseId, index) => ({
      id: exerciseId,
      name: exerciseOptions.find((option) => option.id === exerciseId)?.name || 'Exercise',
      color: getColorForIndex(index),
    })),
    [exerciseOptions, selectedExercises],
  );

  const buildHistoryRows = (docs, filterSet) => {
    const rows = [];
    docs.forEach((doc) => {
      const entries = doc.exerciseSummaries || {};
      const merged = new Map();
      Object.keys(entries).forEach((summaryId) => {
        const summary = entries[summaryId] || {};
        const exerciseId = summary.exerciseId || summaryId;
        if (filterSet && !filterSet.has(exerciseId)) return;
        if (!merged.has(exerciseId)) {
          merged.set(exerciseId, {
            exerciseId,
            name: summary.name || 'Exercise',
            values: [],
            hasNumericData: false,
            source: summary.source || '',
          });
        }
        const bucket = merged.get(exerciseId);
        bucket.hasNumericData = bucket.hasNumericData || Boolean(summary.hasNumericData);
        if (summary.value !== undefined && summary.value !== null) {
          bucket.values.push(Number(summary.value));
        }
      });
      const mergedList = Array.from(merged.values());
      if (!mergedList.length) {
        rows.push({
          weekId: doc.weekId,
          weekStartISO: doc.weekStartISO || doc.weekId,
          unitSystem: doc.unitSystem || 'lbs',
          exerciseId: '',
          exerciseName: '',
          value: '',
          source: '',
          hasNumericData: '',
          createdAt: doc.createdAt || '',
          updatedAt: doc.updatedAt || '',
        });
      } else {
        mergedList.forEach((summary) => {
          const maxValue = summary.values.length ? Math.max(...summary.values) : '';
          rows.push({
            weekId: doc.weekId,
            weekStartISO: doc.weekStartISO || doc.weekId,
            unitSystem: doc.unitSystem || 'lbs',
            exerciseId: summary.exerciseId || '',
            exerciseName: summary.name || '',
            value: maxValue === '' ? '' : maxValue,
            source: summary.source || '',
            hasNumericData: summary.hasNumericData ?? false,
            createdAt: doc.createdAt || '',
            updatedAt: doc.updatedAt || '',
          });
        });
      }
    });
    return rows;
  };

  const downloadCsv = (rows, filename) => {
    const csvRows = rows.length ? rows : [{ message: 'No data available' }];
    const headers = Array.from(
      csvRows.reduce((set, row) => {
        Object.keys(row).forEach((key) => set.add(key));
        return set;
      }, new Set())
    );
    const lines = [
      headers.map((header) => csvEscape(header)).join(','),
      ...csvRows.map((row) => headers.map((header) => csvEscape(row[header])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportHistory = (selectedOnly) => {
    if (!sortedHistory.length) return;
    if (selectedOnly && selectedExercises.length === 0) return;
    const filterSet = selectedOnly ? new Set(selectedExercises) : null;
    const rows = buildHistoryRows(sortedHistory, filterSet);
    downloadCsv(
      rows,
      selectedOnly ? 'workout-history-selected.csv' : 'workout-history-all.csv'
    );
  };

  const handleSaveChartImage = async () => {
    if (!chartRef.current || !filteredHistory.length) return;
    try {
      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(chartRef.current, { cacheBust: true });
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `workout-chart-${new Date().toISOString()}.png`;
      link.click();
    } catch (error) {
      console.error('Failed to save chart image', error);
    }
  };

  const handleAddLibraryExercise = async () => {
    if (!authState.user) return;
    setLibraryStatus('');
    setLibraryError('');
    try {
      const created = await upsertExerciseLibraryItem(authState.user.uid, newExerciseName);
      if (!created) {
        setLibraryError('Enter an exercise name.');
        return;
      }
      setNewExerciseName('');
      setLibraryStatus(`${created.name} saved.`);
    } catch (err) {
      setLibraryError(err.message);
    }
  };

  const handleStartEditLibraryExercise = (exercise) => {
    setEditingExerciseId(exercise.id);
    setEditingExerciseName(exercise.name);
    setPendingDeleteExerciseId('');
    setLibraryStatus('');
    setLibraryError('');
  };

  const handleSaveLibraryExerciseName = async () => {
    if (!authState.user || !editingExerciseId) return;
    setLibraryStatus('');
    setLibraryError('');
    try {
      const updated = await renameExerciseLibraryItem(authState.user.uid, editingExerciseId, editingExerciseName);
      if (!updated) {
        setLibraryError('Enter an exercise name.');
        return;
      }
      setEditingExerciseId('');
      setEditingExerciseName('');
      setLibraryStatus(`${updated.name} saved.`);
    } catch (err) {
      setLibraryError(err.message);
    }
  };

  const handleDeleteLibraryExercise = async (exercise) => {
    if (!authState.user || !exercise?.id) return;
    setLibraryStatus('');
    setLibraryError('');
    try {
      await deleteExerciseLibraryItem(authState.user.uid, exercise.id);
      if (editingExerciseId === exercise.id) {
        setEditingExerciseId('');
        setEditingExerciseName('');
      }
      setPendingDeleteExerciseId('');
      setSelectedExercises((prev) => prev.filter((id) => id !== exercise.id));
      setLibraryStatus(`${exercise.name} deleted.`);
    } catch (err) {
      setLibraryError(err.message);
    }
  };

  if (authState.loading) {
    return (
      <main className="workout-page workout-loading-shell" aria-busy="true" aria-label="Loading workout data">
        <div className="workout-loading-shell__hero" />
        <div className="workout-loading-shell__progress" />
        <div className="workout-loading-shell__card" />
      </main>
    );
  }

  if (!authState.user) {
    return (
      <main className="workout-page">
        <p>You need to sign in to view your workout history.</p>
        <button type="button" className="btn" onClick={() => navigate('/workout')}>
          Back to Workout
        </button>
      </main>
    );
  }

  return (
    <main className={`workout-page${isDeloadWeek ? ' workout-page--deload' : ''}`}>
      <header className="workout-hero workout-hero--settings">
        <div>
          <h1>Workout Data</h1>
          <p className="help-text">Visualize your weekly strength progress.</p>
        </div>
        <button
          type="button"
          className="workout-hero__back"
          onClick={() => navigate('/workout')}
          aria-label="Back"
        >
          <img src="/icons/chevron-left.svg" alt="" aria-hidden="true" />
        </button>
      </header>
      {isDeloadWeek && (
        <div className="deload-banner" role="status" aria-live="polite">
          <strong>DELOAD WEEK ACTIVE</strong>
          <span>Exercise weights reduced by {Math.round(deloadState.deloadPercent)}%.</span>
        </div>
      )}
      <section className="workout-panel workout-panel--data">
        <div className="workout-toolbar workout-toolbar--data">
          <div>
            <h2>Exercises</h2>
            <p className="help-text">Select up to {MAX_SERIES} exercises to compare.</p>
          </div>
          <div className="range-toggle">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                className={option === rangeWeeks ? 'is-active' : ''}
                onClick={() => setRangeWeeks(option)}
              >
                Last {option}w
              </button>
            ))}
          </div>
        </div>
        <div className="data-actions">
          <div className="data-actions__group">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => handleExportHistory(false)}
              disabled={!sortedHistory.length}
            >
              Export all data
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => handleExportHistory(true)}
              disabled={!sortedHistory.length || !selectedExercises.length}
            >
              Export selected
            </button>
          </div>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={handleSaveChartImage}
            disabled={!filteredHistory.length}
          >
            Save graph image
          </button>
        </div>
        <div className="exercise-picker" ref={dropdownRef}>
          <div className={`exercise-search${isDropdownOpen ? ' is-open' : ''}`}>
            <input
              type="text"
              placeholder={exerciseOptions.length ? 'Search exercises…' : 'No history yet'}
              value={exerciseSearch}
              onChange={(event) => {
                setExerciseSearch(event.target.value);
                setIsDropdownOpen(true);
              }}
              onFocus={() => setIsDropdownOpen(true)}
              disabled={!exerciseOptions.length}
            />
            <button
              type="button"
              className="exercise-search__toggle"
              onClick={() => setIsDropdownOpen((prev) => !prev)}
              disabled={!exerciseOptions.length}
              aria-label="Toggle exercise list"
            >
              {isDropdownOpen ? '▲' : '▼'}
            </button>
          </div>
          {exerciseOptions.length === 0 && (
            <p className="help-text">History populates after your first full week.</p>
          )}
          {isDropdownOpen && exerciseOptions.length > 0 && (
            <ul className="exercise-dropdown">
              {filteredExerciseOptions.length === 0 && (
                <li className="exercise-dropdown__empty">No matches</li>
              )}
              {filteredExerciseOptions.map((option) => {
                const isSelected = selectedExercises.includes(option.id);
                const atLimit = selectedExercises.length >= MAX_SERIES;
                return (
                  <li key={option.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedExercises((prev) => {
                          if (prev.includes(option.id)) {
                            return prev;
                          }
                          if (atLimit) return prev;
                          return [...prev, option.id];
                        });
                        setExerciseSearch('');
                        setIsDropdownOpen(false);
                      }}
                      disabled={isSelected || atLimit}
                    >
                      {option.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {selectedExercises.length > 0 && (
            <div className="exercise-selected">
        {selectedExercises.map((exerciseId, idx) => {
                const option = exerciseOptions.find((opt) => opt.id === exerciseId);
                const color = getColorForIndex(idx);
                return (
                  <span key={exerciseId} className="exercise-chip" style={{ borderColor: color }}>
                    <span className="exercise-chip__dot" style={{ background: color }} />
                    {option?.name || 'Exercise'}
                    <button
                      type="button"
                      className="exercise-chip__remove"
                      onClick={() => {
                        setSelectedExercises((prev) => prev.filter((id) => id !== exerciseId));
                      }}
                      aria-label={`Remove ${option?.name || 'exercise'}`}
                    >
                      <img src="/icons/trash.svg" alt="" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          {selectedExercises.length === 0 && (
            <p className="help-text">Pick up to {MAX_SERIES} exercises to plot.</p>
          )}
        </div>
      </section>
      <section className="workout-panel workout-panel--graph">
        <div className="workout-panel__header">
          <h2>Weekly max set weight</h2>
          <span className="help-text">Values shown in {unitLabel}</span>
        </div>
        {filteredHistory.length === 0 && (
          <div className="chart-empty">
            <p>No history yet. Come back after the next week rollover.</p>
          </div>
        )}
        {filteredHistory.length > 0 && (
          <div className="chart-wrapper" ref={chartRef}>
            <Suspense fallback={<div className="chart-skeleton" aria-label="Loading chart" />}>
              <WorkoutDataChart data={chartData} series={chartSeries} />
            </Suspense>
          </div>
        )}
      </section>
      <section className="workout-panel">
        <div className="workout-panel__header">
          <div>
            <h2>Exercise Library</h2>
            <p className="help-text">Manage saved exercise names used for workout history tracking.</p>
          </div>
          <span className="tag">{exerciseLibrary.length} saved</span>
        </div>
        <div className="exercise-library-tools">
          <label>
            Add an exercise
            <div className="exercise-library-tools__row">
              <input
                type="text"
                value={newExerciseName}
                onChange={(event) => setNewExerciseName(event.target.value)}
                placeholder="Exercise name"
              />
              <button type="button" className="btn btn--secondary" onClick={handleAddLibraryExercise}>
                Add
              </button>
            </div>
          </label>
          <label>
            Search saved exercises
            <input
              type="text"
              value={librarySearch}
              onChange={(event) => setLibrarySearch(event.target.value)}
              placeholder="Search exercises"
            />
          </label>
        </div>
        {libraryStatus && <p className="status-banner">{libraryStatus}</p>}
        {libraryError && <p className="form-error">{libraryError}</p>}
        <div className="exercise-library-list">
          {filteredExerciseLibrary.slice(0, 120).map((exercise) => (
            <div key={exercise.id} className="exercise-library-item">
              {editingExerciseId === exercise.id ? (
                <>
                  <input
                    type="text"
                    value={editingExerciseName}
                    onChange={(event) => setEditingExerciseName(event.target.value)}
                  />
                  <div className="exercise-library-item__actions">
                    <button type="button" className="btn btn--secondary" onClick={handleSaveLibraryExerciseName}>
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setEditingExerciseId('');
                        setEditingExerciseName('');
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span>{exercise.name}</span>
                  <div className="exercise-library-item__actions">
                    {pendingDeleteExerciseId === exercise.id ? (
                      <div className="interval-plan-confirm">
                        <span className="interval-plan-confirm__label">Delete?</span>
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={() => setPendingDeleteExerciseId('')}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn--danger"
                          onClick={() => handleDeleteLibraryExercise(exercise)}
                        >
                          Confirm
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={() => handleStartEditLibraryExercise(exercise)}
                        >
                          Edit name
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => {
                            setEditingExerciseId('');
                            setEditingExerciseName('');
                            setPendingDeleteExerciseId(exercise.id);
                            setLibraryStatus('');
                            setLibraryError('');
                          }}
                          aria-label={`Delete ${exercise.name}`}
                        >
                          <img src="/icons/trash.svg" alt="" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          ))}
          {filteredExerciseLibrary.length === 0 && (
            <p className="help-text">No saved exercises found.</p>
          )}
        </div>
      </section>
    </main>
  );
}

export default WorkoutData;
