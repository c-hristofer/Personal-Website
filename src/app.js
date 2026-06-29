import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Nav from './components/nav';
import {
  loadWorkoutData,
  loadWorkoutHub,
  loadWorkoutSettings,
} from './workout/routes';

const HomePage = lazy(() => import('./components/home-page'));
const AI = lazy(() => import('./components/ai'));
const PersonalProjects = lazy(() => import('./components/personal-projects'));
const WebDesign = lazy(() => import('./components/web-design'));
const Reccomendations = lazy(() => import('./components/reccomendations'));
const WorkRelated = lazy(() => import('./components/work-related'));
const RockPaperScissors = lazy(() => import('./components/rock-paper-scissors'));
const FellowshipInformation = lazy(() => import('./components/fellowship-information'));
const FlightPath = lazy(() => import('./components/flightpath'));
const Cybersecurity = lazy(() => import('./components/cybersecurity'));
const AmazonClone = lazy(() => import('./components/amazon-clone'));
const Calculator = lazy(() => import('./components/calculator'));
const CoinFlip = lazy(() => import('./components/coin-flip'));
const ToDo = lazy(() => import('./components/to-do'));
const ToDoSignIn = lazy(() => import('./components/to-do-signin'));
const WordleSolver = lazy(() => import('./components/wordle-solver'));
const BasketballPredictor = lazy(() => import('./components/basketball-predictor'));
const Makemore = lazy(() => import('./components/makemore'));
const WorkoutHub = lazy(loadWorkoutHub);
const WorkoutSettings = lazy(loadWorkoutSettings);
const WorkoutData = lazy(loadWorkoutData);
const IntervalTimerProject = lazy(() => import('./components/interval-timer'));
const IntervalTimerSettings = lazy(() => import('./components/interval-timer-settings'));

function RouteLoading() {
  return (
    <main className="route-loading" aria-busy="true" aria-label="Loading page">
      <div className="route-loading__header" />
      <div className="route-loading__panel" />
      <div className="route-loading__panel route-loading__panel--short" />
    </main>
  );
}

function App() {
  return (
    <Router>
      <div className="app-container">
        <Nav />
        <div className="content">
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/ai" element={<AI />} />
              <Route path="/personal-projects" element={<PersonalProjects />} />
              <Route path="/web-design" element={<WebDesign />} />
              <Route path="/reccomendations" element={<Reccomendations />} />
              <Route path="/work-related" element={<WorkRelated />} />
              <Route path="/rock-paper-scissors" element={<RockPaperScissors />} />
              <Route path="/fellowship-information" element={<FellowshipInformation />} />
              <Route path="/flightpath" element={<FlightPath />} />
              <Route path="/cybersecurity" element={<Cybersecurity />} />
              <Route path="/amazon-clone" element={<AmazonClone />} />
              <Route path="/calculator" element={<Calculator />} />
              <Route path="/coin-flip" element={<CoinFlip />} />
              <Route path="/to-do" element={<ToDo />} />
              <Route path="/to-do-signin" element={<ToDoSignIn />} />
              <Route path="/wordle-solver" element={<WordleSolver />} />
              <Route path="/basketball-predictor" element={<BasketballPredictor />} />
              <Route path="/makemore" element={<Makemore />} />
              <Route path="/workout" element={<WorkoutHub />} />
              <Route path="/workout/settings" element={<WorkoutSettings />} />
              <Route path="/workout/data" element={<WorkoutData />} />
              <Route path="/interval-timer" element={<IntervalTimerProject />} />
              <Route path="/interval-timer/settings" element={<IntervalTimerSettings />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </Router>
  );
}

export default App;
