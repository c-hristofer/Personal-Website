import '../styles/style.css';

function StrengthPlan() {
  return (
    <main className="project-page project-page--strengthplan">
      <header className="project-hero">
        <div>
          <p className="project-eyebrow">Native iOS + watchOS app</p>
          <h1>StrengthPlan</h1>
          <p className="project-lede">
            A focused training system for planning workouts, running live sessions, and understanding progress across iPhone and Apple Watch.
          </p>
        </div>
        <img className="project-icon" src="/images/strengthplan/icon.png" alt="StrengthPlan app icon" />
      </header>

      <figure className="project-shot project-shot--phone">
        <img src="/images/strengthplan/session.png" alt="StrengthPlan session screen showing the weekly workout selector" />
        <figcaption>The Session home keeps the training week, progress, quick-start controls, and a direct path back to planning in one place.</figcaption>
      </figure>

      <section className="project-story">
        <div>
          <p className="project-eyebrow">Why I built it</p>
          <h2>Training plans should adapt without losing structure</h2>
        </div>
        <p>
          StrengthPlan grew from a web-based workout tracker into a native Apple-platform product. The redesign separates reusable workout templates, repeating schedules, and completed sessions so a plan can change without rewriting history. The result is a clearer model for both the person training and the software storing their progress.
        </p>
      </section>

      <section className="feature-grid" aria-label="StrengthPlan features">
        <article>
          <span>01</span>
          <h3>Flexible planning</h3>
          <p>Create strength, interval, cardio, and swimming sessions, then arrange them in a repeating one-to-eight-week schedule.</p>
        </article>
        <article>
          <span>02</span>
          <h3>Live training</h3>
          <p>Log sets, repetitions, weight, phases, and cardio results while preserving an active session through normal interruptions.</p>
        </article>
        <article>
          <span>03</span>
          <h3>Apple ecosystem</h3>
          <p>Use a paired Apple Watch for eligible workouts and connect Apple Health when the user chooses to share data.</p>
        </article>
      </section>

      <section className="project-build">
        <div>
          <p className="project-eyebrow">Under the hood</p>
          <h2>A product shaped by reliability</h2>
        </div>
        <p>
          I built StrengthPlan in SwiftUI with a Firebase-backed data layer, local persistence, queued writes, and session journaling. Its architecture treats a workout in progress as an operational state that must survive connectivity changes—not just as a screen full of form fields. That systems thinking is the part of the project I’m proudest of.
        </p>
        <ul className="tech-list" aria-label="StrengthPlan technologies">
          <li>Swift</li><li>SwiftUI</li><li>watchOS</li><li>HealthKit</li><li>Firebase</li><li>StoreKit</li>
        </ul>
      </section>
    </main>
  );
}

export default StrengthPlan;
