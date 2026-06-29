export const loadWorkoutHub = () => import('../components/workout/workout-hub');
export const loadWorkoutSettings = () => import('../components/workout/workout-settings');
export const loadWorkoutData = () => import('../components/workout/workout-data');

const prefetch = (loader) => loader().catch(() => undefined);

export const prefetchWorkoutSettings = () => prefetch(loadWorkoutSettings);
export const prefetchWorkoutData = () => prefetch(loadWorkoutData);
export const prefetchWorkoutRoutes = () => Promise.all([
  prefetchWorkoutSettings(),
  prefetchWorkoutData(),
]);
